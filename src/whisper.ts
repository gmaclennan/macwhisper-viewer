// Reading MacWhisper .whisper files.
//
// A .whisper file is a ZIP archive containing:
//   metadata.json   transcript segments (times in ms), word timings, speakers
//   originalAudio   the original media file (extension in metadata.originalMediaExtension)
//   <videoMediaFilename>.<videoMediaExtension>   the video, when the recording has one
//   version
//
// Everything happens in the browser: the archive is read with random access from
// the File the user dropped, so only metadata.json is actually read into memory.
import { ZipReader, type ZipEntry } from '@gmaclennan/zip-reader'
import { BlobSource } from '@gmaclennan/zip-reader/blob-source'

interface Word {
	/** Start time in ms */
	start: number
	text: string
	/** Preceded by a space */
	space: boolean
}

interface Paragraph {
	/** Index into Transcript.speakers, or -1 for none */
	speaker: number
	start: number
	words: Word[]
}

export interface Transcript {
	title: string
	recordedAt: string
	model: string
	speakers: { name: string }[]
	paragraphs: Paragraph[]
	media: Blob
	/** Copy the media into memory, for browsers that can't play a slice of the dropped file */
	copyMedia: () => Promise<Blob>
	isVideo: boolean
}

export class WhisperFileError extends Error {}

/** Start a new paragraph if the gap between segments is longer than this */
const GAP_MS = 3000
/** ...or the paragraph would run longer than this */
const MAX_PARAGRAPH_MS = 90_000
/** Refuse absurdly large metadata rather than exhausting memory */
const MAX_METADATA_BYTES = 200 * 1024 * 1024

const MIME: Record<string, string> = {
	m4a: 'audio/mp4',
	mp4: 'video/mp4',
	m4v: 'video/mp4',
	mov: 'video/quicktime',
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	aac: 'audio/aac',
	flac: 'audio/flac',
	ogg: 'audio/ogg',
	opus: 'audio/ogg',
	webm: 'video/webm',
	mkv: 'video/x-matroska',
}
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv'])

export async function openWhisperFile(
	file: Blob & { name?: string },
): Promise<Transcript> {
	let zip: ZipReader
	try {
		zip = await ZipReader.from(new BlobSource(file))
	} catch {
		throw new WhisperFileError(
			"This doesn't look like a MacWhisper .whisper file (it isn't a zip archive).",
		)
	}

	const entries = new Map<string, ZipEntry>()
	for await (const entry of zip) entries.set(entry.name, entry)
	const metaEntry = entries.get('metadata.json')
	if (!metaEntry)
		throw new WhisperFileError(
			"This archive has no metadata.json, so it isn't a .whisper file.",
		)
	if (metaEntry.uncompressedSize > MAX_METADATA_BYTES)
		throw new WhisperFileError('The transcript data is too large to open.')

	let meta: WhisperMetadata
	try {
		meta = JSON.parse(await new Response(metaEntry.readable()).text())
	} catch {
		throw new WhisperFileError('The transcript data in this file is damaged.')
	}
	const videoEntry =
		meta.videoMediaFilename && meta.videoMediaExtension
			? entries.get(`${meta.videoMediaFilename}.${meta.videoMediaExtension}`)
			: undefined
	const mediaEntry = videoEntry ?? entries.get('originalAudio')
	if (!mediaEntry)
		throw new WhisperFileError(
			"This .whisper file doesn't contain the original audio.",
		)
	const ext = (
		(videoEntry ? meta.videoMediaExtension : meta.originalMediaExtension) ||
		'm4a'
	).toLowerCase()
	let type = MIME[ext] ?? 'application/octet-stream'
	let media = await entryAsBlob(file, mediaEntry, type)
	// MacWhisper labels originalAudio "mp4" even when it holds only audio
	const isVideo = VIDEO_EXTENSIONS.has(ext) && !(await isAudioOnlyMp4(media))
	if (VIDEO_EXTENSIONS.has(ext) && !isVideo) {
		type = 'audio/mp4'
		media = media.slice(0, media.size, type)
	}
	const copyMedia = async () =>
		new Blob([await new Response(mediaEntry.readable()).arrayBuffer()], {
			type,
		})
	const { speakers, paragraphs } = buildParagraphs(meta)
	const baseName = (file.name ?? '').replace(/\.whisper$/i, '')
	const title = meta.originalMediaFilename || baseName || 'Transcript'

	return {
		title,
		recordedAt: recordingDate(title) || recordingDate(baseName),
		model: meta.modelQualityID ?? '',
		speakers,
		paragraphs,
		media,
		copyMedia,
		isVideo,
	}
}

/**
 * Get an entry's contents as a Blob. A stored (uncompressed) entry is returned as
 * a slice of the original file, so nothing is copied and the media element reads
 * straight from disk. Compressed entries are streamed into a new Blob.
 */
async function entryAsBlob(
	file: Blob,
	entry: ZipEntry,
	type: string,
): Promise<Blob> {
	if (!entry.isCompressed && !entry.isEncrypted) {
		const start = await entryDataOffset(file, entry.fileHeaderOffset)
		const end = start + entry.uncompressedSize
		if (end <= file.size) return file.slice(start, end, type)
	}
	const blob = await new Response(entry.readable()).blob()
	return new Blob([blob], { type })
}

/**
 * Offset of an entry's data: its local file header is 30 bytes, followed by the
 * file name and extra field, whose lengths are in the header.
 * (zip-reader exposes fileHeaderOffset but not the data offset.)
 */
async function entryDataOffset(
	file: Blob,
	headerOffset: number,
): Promise<number> {
	const header = new DataView(
		await file.slice(headerOffset, headerOffset + 30).arrayBuffer(),
	)
	if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) {
		throw new WhisperFileError(
			'The audio inside this .whisper file is damaged.',
		)
	}
	return (
		headerOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
	)
}

async function isAudioOnlyMp4(media: Blob): Promise<boolean> {
	const head = new TextDecoder('latin1').decode(
		await media.slice(4, 12).arrayBuffer(),
	)
	return /^ftypM4[ABP] $/.test(head)
}

interface WhisperMetadata {
	originalMediaExtension?: string
	videoMediaFilename?: string
	videoMediaExtension?: string
	originalMediaFilename?: string
	modelQualityID?: string
	speakers?: { id: string; name?: string }[]
	transcripts?: {
		start: number
		end: number
		text: string
		speaker?: { id?: string; name?: string } | null
		words?: { text: string; startTime: number; endTime: number }[]
	}[]
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

function buildParagraphs(meta: WhisperMetadata) {
	const speakers: { name: string }[] = []
	const index = new Map<string, number>()
	for (const s of meta.speakers ?? []) {
		index.set(s.id, speakers.length)
		speakers.push({ name: s.name || `Speaker ${speakers.length + 1}` })
	}
	const speakerOf = (sp?: { id?: string; name?: string } | null): number => {
		if (!sp?.id) return -1
		let i = index.get(sp.id)
		if (i === undefined) {
			i = speakers.length
			index.set(sp.id, i)
			speakers.push({ name: sp.name || 'Unknown' })
		}
		return i
	}

	// MacWhisper's own editor can display segments out of order, so always sort.
	const segments = [...(meta.transcripts ?? [])].sort(
		(a, b) => a.start - b.start || a.end - b.end,
	)
	const paragraphs: Paragraph[] = []
	let current: (Paragraph & { end: number }) | undefined

	for (const seg of segments) {
		const speaker = speakerOf(seg.speaker)
		const words = seg.words ?? []
		let segWords: Word[]
		if (
			words.length &&
			norm(words.map((w) => w.text).join('')) === norm(seg.text)
		) {
			segWords = words
				.filter((w) => w.text.trim())
				.map((w, i) => ({
					start: w.startTime,
					text: w.text.trim(),
					space: i === 0 || /^\s/.test(w.text),
				}))
		} else {
			// The segment text was edited by hand: keep the edit and highlight the whole segment.
			segWords = norm(seg.text)
				? [{ start: seg.start, text: norm(seg.text), space: true }]
				: []
		}
		if (!segWords.length) continue

		if (
			!current ||
			current.speaker !== speaker ||
			seg.start - current.end > GAP_MS ||
			seg.end - current.start > MAX_PARAGRAPH_MS
		) {
			current = { speaker, start: seg.start, end: seg.end, words: [] }
			paragraphs.push(current)
		}
		current.words.push(...segWords)
		current.end = Math.max(current.end, seg.end)
	}
	for (const p of paragraphs) {
		p.words[0].space = false
		delete (p as Partial<Paragraph & { end: number }>).end
	}
	return { speakers, paragraphs }
}

/** Recording date from a phone-style name like "20261117-11429 pm" (YYYYMMDD-HMMSS am/pm). */
function recordingDate(name: string): string {
	const m = /(\d{4})(\d{2})(\d{2})-(\d{1,2})(\d{2})(\d{2})\W*([ap]m)?/i.exec(
		name,
	)
	if (!m) return ''
	const [, y, mo, d, h, mi, , ampm] = m
	const date = new Date(Date.UTC(+y, +mo - 1, +d))
	if (date.getUTCMonth() !== +mo - 1) return ''
	const day = date.toLocaleDateString(undefined, {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC',
	})
	return `${day}, ${+h}:${mi}${ampm ? ' ' + ampm.toLowerCase() : ''}`
}
