import { describe, expect, test } from 'vitest'
import { ZipWriter } from 'zip-writer'

import { openWhisperFile, WhisperFileError } from '../src/whisper'

const audio = new Uint8Array(4096).map((_, i) => (i * 31) % 256)

type Segment = {
	start: number
	end: number
	text: string
	speaker?: { id: string; name?: string } | null
	words?: { text: string; startTime: number; endTime: number }[]
}

function words(start: number, ...texts: string[]) {
	return texts.map((text, i) => ({
		text,
		startTime: start + i * 100,
		endTime: start + i * 100 + 90,
	}))
}

async function zip(
	entries: {
		name: string
		data: Uint8Array<ArrayBuffer> | string
		store?: boolean
	}[],
	name = 'recording.whisper',
) {
	const writer = new ZipWriter()
	const output = new Response(writer.readable).blob()
	for (const { data, ...options } of entries) {
		await writer.addEntry({ ...options, readable: new Blob([data]).stream() })
	}
	await writer.finalize()
	return new File([await output], name)
}

function whisperFile(
	meta: Record<string, unknown>,
	{
		name,
		storeAudio = true,
		audioData = audio,
		extraEntries = [],
	}: {
		name?: string
		storeAudio?: boolean
		audioData?: Uint8Array<ArrayBuffer>
		extraEntries?: { name: string; data: Uint8Array<ArrayBuffer> }[]
	} = {},
) {
	return zip(
		[
			{ name: 'version', data: '1' },
			{ name: 'metadata.json', data: JSON.stringify(meta) },
			{ name: 'originalAudio', data: audioData, store: storeAudio },
			...extraEntries.map((e) => ({ ...e, store: true })),
		],
		name,
	)
}

const alice = { id: 'a', name: 'Alice' }
const bob = { id: 'b', name: 'Bob' }

async function bytes(blob: Blob) {
	return new Uint8Array(await blob.arrayBuffer())
}

describe('media', () => {
	test('stored audio is a slice of the file with the right bytes', async () => {
		const file = await whisperFile({
			originalMediaExtension: 'm4a',
			transcripts: [],
		})
		const t = await openWhisperFile(file)
		expect(t.media.type).toBe('audio/mp4')
		expect(t.isVideo).toBe(false)
		expect(await bytes(t.media)).toEqual(audio)
	})

	test('compressed audio is decompressed', async () => {
		const file = await whisperFile({ transcripts: [] }, { storeAudio: false })
		const t = await openWhisperFile(file)
		expect(await bytes(t.media)).toEqual(audio)
	})

	test('copyMedia returns the same bytes and type', async () => {
		const file = await whisperFile({
			originalMediaExtension: 'mp3',
			transcripts: [],
		})
		const t = await openWhisperFile(file)
		const copy = await t.copyMedia()
		expect(copy.type).toBe('audio/mpeg')
		expect(await bytes(copy)).toEqual(audio)
	})

	test('video extensions are flagged as video', async () => {
		for (const ext of ['mp4', 'mov', 'mkv']) {
			const file = await whisperFile({
				originalMediaExtension: ext,
				transcripts: [],
			})
			const t = await openWhisperFile(file)
			expect(t.isVideo).toBe(true)
			expect(t.media.type).toMatch(/^video\//)
		}
	})
})

describe('video', () => {
	const video = new Uint8Array(2048).map((_, i) => (i * 7) % 256)

	test('plays the separate video entry when there is one', async () => {
		const t = await openWhisperFile(
			await whisperFile(
				{
					originalMediaExtension: 'mp4',
					videoMediaFilename: 'ABC_transcription',
					videoMediaExtension: 'mp4',
					transcripts: [],
				},
				{ extraEntries: [{ name: 'ABC_transcription.mp4', data: video }] },
			),
		)
		expect(t.isVideo).toBe(true)
		expect(t.media.type).toBe('video/mp4')
		expect(await bytes(t.media)).toEqual(video)
		expect(await bytes(await t.copyMedia())).toEqual(video)
	})

	test('falls back to originalAudio when the video entry is missing', async () => {
		const t = await openWhisperFile(
			await whisperFile({
				videoMediaFilename: 'missing',
				videoMediaExtension: 'mp4',
				transcripts: [],
			}),
		)
		expect(await bytes(t.media)).toEqual(audio)
	})

	test('an audio-only MP4 labelled mp4 plays as audio', async () => {
		const m4a = new Uint8Array(64)
		m4a.set(new TextEncoder().encode('ftypM4A '), 4)
		const t = await openWhisperFile(
			await whisperFile(
				{ originalMediaExtension: 'mp4', transcripts: [] },
				{ audioData: m4a },
			),
		)
		expect(t.isVideo).toBe(false)
		expect(t.media.type).toBe('audio/mp4')
		expect((await t.copyMedia()).type).toBe('audio/mp4')
		expect(await bytes(t.media)).toEqual(m4a)
	})
})

describe('transcript', () => {
	test('groups segments into paragraphs per speaker', async () => {
		const segments: Segment[] = [
			{
				start: 0,
				end: 500,
				text: ' Hello there.',
				speaker: alice,
				words: words(0, ' Hello', ' there.'),
			},
			{
				start: 600,
				end: 900,
				text: ' How are you?',
				speaker: alice,
				words: words(600, ' How', ' are', ' you?'),
			},
			{
				start: 1000,
				end: 1500,
				text: ' Fine.',
				speaker: bob,
				words: words(1000, ' Fine.'),
			},
		]
		const t = await openWhisperFile(
			await whisperFile({ speakers: [alice, bob], transcripts: segments }),
		)
		expect(t.speakers).toEqual([{ name: 'Alice' }, { name: 'Bob' }])
		expect(t.paragraphs.map((p) => [p.speaker, p.start])).toEqual([
			[0, 0],
			[1, 1000],
		])
		const [first] = t.paragraphs
		expect(first.words.map((w) => w.text)).toEqual([
			'Hello',
			'there.',
			'How',
			'are',
			'you?',
		])
		expect(first.words[0].space).toBe(false)
		expect(first.words.slice(1).every((w) => w.space)).toBe(true)
	})

	test('starts a new paragraph after a long gap', async () => {
		const t = await openWhisperFile(
			await whisperFile({
				transcripts: [
					{ start: 0, end: 500, text: 'One', speaker: alice },
					{ start: 5000, end: 5500, text: 'Two', speaker: alice },
				],
			}),
		)
		expect(t.paragraphs).toHaveLength(2)
	})

	test('sorts segments by start time', async () => {
		const t = await openWhisperFile(
			await whisperFile({
				transcripts: [
					{ start: 1000, end: 1500, text: 'second' },
					{ start: 0, end: 500, text: 'first' },
				],
			}),
		)
		expect(t.paragraphs[0].words.map((w) => w.text)).toEqual([
			'first',
			'second',
		])
	})

	test('an edited segment is highlighted as a whole', async () => {
		const t = await openWhisperFile(
			await whisperFile({
				transcripts: [
					{
						start: 200,
						end: 900,
						text: ' Edited by hand',
						words: words(200, ' Original', ' words'),
					},
				],
			}),
		)
		expect(t.paragraphs[0].words).toEqual([
			{ start: 200, text: 'Edited by hand', space: false },
		])
	})

	test('speakers missing from the speaker list are added', async () => {
		const t = await openWhisperFile(
			await whisperFile({
				speakers: [alice],
				transcripts: [{ start: 0, end: 1, text: 'Hi', speaker: { id: 'x' } }],
			}),
		)
		expect(t.speakers).toEqual([{ name: 'Alice' }, { name: 'Unknown' }])
		expect(t.paragraphs[0].speaker).toBe(1)
	})
})

describe('title and date', () => {
	test('uses the original media file name and parses the recording date', async () => {
		const t = await openWhisperFile(
			await whisperFile({
				originalMediaFilename: '20261117-11429 pm',
				modelQualityID: 'large-v3',
				transcripts: [],
			}),
		)
		expect(t.title).toBe('20261117-11429 pm')
		expect(t.recordedAt).toMatch(/2026/)
		expect(t.recordedAt).toMatch(/1:14 pm$/)
		expect(t.model).toBe('large-v3')
	})

	test('falls back to the file name', async () => {
		const t = await openWhisperFile(
			await whisperFile({ transcripts: [] }, { name: 'Interview.whisper' }),
		)
		expect(t.title).toBe('Interview')
		expect(t.recordedAt).toBe('')
	})
})

describe('errors', () => {
	test('not a zip', async () => {
		await expect(
			openWhisperFile(new File(['hello'], 'x.whisper')),
		).rejects.toThrow(WhisperFileError)
	})

	test('missing metadata or audio', async () => {
		const noMeta = await zip([{ name: 'originalAudio', data: audio }])
		await expect(openWhisperFile(noMeta)).rejects.toThrow(/metadata\.json/)
		const noAudio = await zip([{ name: 'metadata.json', data: '{}' }])
		await expect(openWhisperFile(noAudio)).rejects.toThrow(/original audio/)
	})

	test('damaged metadata', async () => {
		const file = await zip([
			{ name: 'metadata.json', data: '{not json' },
			{ name: 'originalAudio', data: audio },
		])
		await expect(openWhisperFile(file)).rejects.toThrow(WhisperFileError)
	})
})
