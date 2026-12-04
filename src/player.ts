// Transcript player: media controls, word-level highlighting that follows playback,
// click-to-seek, search, and #t= deep links.
import type { Transcript } from './whisper'

const PALETTE = [
	'#d1495b',
	'#2e86ab',
	'#3c9d5d',
	'#c77d1a',
	'#8e5ac8',
	'#1b998b',
	'#e0607e',
	'#5a6fd6',
	'#a0742c',
	'#4f8f2f',
	'#c2410c',
	'#0f766e',
	'#9333ea',
	'#b45309',
	'#2563eb',
]
const colorOf = (sp: number) => (sp < 0 ? '#888' : PALETTE[sp % PALETTE.length])

function fmt(ms: number) {
	const s = Math.floor(ms / 1000),
		h = Math.floor(s / 3600),
		m = Math.floor((s % 3600) / 60),
		x = s % 60
	return (
		(h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) +
		':' +
		String(x).padStart(2, '0')
	)
}

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Record<string, unknown> = {},
	...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag)
	Object.assign(e, props)
	e.append(...children)
	return e
}

export function mountPlayer(root: HTMLElement, t: Transcript): () => void {
	const ac = new AbortController()
	const on = <T extends EventTarget>(
		target: T,
		type: string,
		fn: (e: any) => void,
		opts: AddEventListenerOptions = {},
	) => target.addEventListener(type, fn, { ...opts, signal: ac.signal })

	let mediaUrl = URL.createObjectURL(t.media)
	const media: HTMLMediaElement = document.createElement(
		t.isVideo ? 'video' : 'audio',
	)
	Object.assign(media, {
		controls: true,
		preload: 'auto',
		src: mediaUrl,
		className: 'media',
	})

	// Fallback: if the browser can't play a slice of the dropped file, copy it into
	// memory once and retry (also verifies the audio's CRC32).
	let triedCopy = false
	const useCopy = async () => {
		if (triedCopy) return
		triedCopy = true
		const at = media.currentTime
		try {
			const copy = await t.copyMedia()
			if (ac.signal.aborted) return
			URL.revokeObjectURL(mediaUrl)
			mediaUrl = URL.createObjectURL(copy)
			media.src = mediaUrl
			if (at) media.currentTime = at
		} catch (err) {
			console.error("Couldn't read the audio", err)
			if (!ac.signal.aborted) mediaError.hidden = false
		}
	}
	media.addEventListener(
		'error',
		() => {
			if (triedCopy) mediaError.hidden = false
			else void useCopy()
		},
		{ signal: ac.signal },
	)
	const stallTimer = window.setTimeout(() => {
		if (media.readyState === 0) void useCopy()
	}, 10_000)

	const rate = el(
		'select',
		{ title: 'Playback speed' },
		...['0.75', '1', '1.25', '1.5', '1.75', '2'].map((v) =>
			el('option', { value: v, selected: v === '1' }, v + '×'),
		),
	)
	const mediaError = el(
		'p',
		{ className: 'status error', hidden: true },
		"Couldn't play the recording in this file.",
	)
	const back = el('button', { title: 'Back 10 s', type: 'button' }, '−10s')
	const fwd = el('button', { title: 'Forward 10 s', type: 'button' }, '+10s')
	const q = el('input', { type: 'search', placeholder: 'Search transcript…' })
	const prev = el(
		'button',
		{ title: 'Previous match (Shift+Enter)', type: 'button' },
		'↑',
	)
	const next = el(
		'button',
		{ title: 'Next match (Enter)', type: 'button' },
		'↓',
	)
	const count = el('span', { className: 'count' })
	const openAnother = el(
		'button',
		{ type: 'button', className: 'link' },
		'Open another file',
	)

	const used = new Set(t.paragraphs.map((p) => p.speaker))
	const legend = el(
		'div',
		{ className: 'legend' },
		...t.speakers.flatMap((s, i) => {
			if (!used.has(i)) return []
			const e = el('span', {}, s.name)
			e.style.setProperty('--c', colorOf(i))
			return [e]
		}),
	)

	const header = el(
		'header',
		{},
		el(
			'div',
			{ className: 'wrap' },
			el(
				'div',
				{ className: 'titlerow' },
				el(
					'div',
					{},
					el('h1', {}, t.title),
					el(
						'div',
						{ className: 'meta' },
						[t.recordedAt, t.model && `transcribed with ${t.model}`]
							.filter(Boolean)
							.join(' · '),
					),
				),
				openAnother,
			),
			el('div', { className: 'bar' }, media, back, fwd, rate),
			mediaError,
			el('div', { className: 'bar' }, q, prev, next, count),
			legend,
		),
	)

	// Transcript
	const wStart: number[] = [],
		wEl: HTMLSpanElement[] = [],
		wPara: number[] = []
	const paraEls: HTMLElement[] = [],
		paraText: string[] = [],
		paraOffs: [number, number, number][][] = []
	const main = el('main', { className: 'wrap' })
	const frag = document.createDocumentFragment()
	let last = 0
	t.paragraphs.forEach((p, pi) => {
		const time = el(
			'a',
			{ href: `#t=${Math.floor(p.start / 1000)}` },
			fmt(p.start),
		)
		time.dataset.i = String(wStart.length)
		const text = el('div', { className: 't' })
		let plain = ''
		const offs: [number, number, number][] = []
		for (const w of p.words) {
			if (w.space) {
				text.append(' ')
				plain += ' '
			}
			const span = el('span', {}, w.text)
			span.dataset.i = String(wStart.length)
			text.append(span)
			offs.push([plain.length, plain.length + w.text.length, wStart.length])
			plain += w.text
			last = Math.max(last, w.start) // keep start times monotonic for binary search
			wStart.push(last)
			wEl.push(span)
			wPara.push(pi)
		}
		const row = el(
			'div',
			{ className: 'p' },
			el(
				'div',
				{ className: 'who' },
				el('b', {}, p.speaker < 0 ? '' : t.speakers[p.speaker].name),
				time,
			),
			text,
		)
		row.style.setProperty('--c', colorOf(p.speaker))
		frag.append(row)
		paraEls.push(row)
		paraText.push(plain.toLowerCase())
		paraOffs.push(offs)
	})
	main.append(frag)

	const followBtn = el(
		'button',
		{ type: 'button', className: 'follow' },
		'↓ Follow playback',
	)
	root.replaceChildren(header, main, followBtn)
	document.title = t.title

	// Playback highlighting
	let curW = -1,
		curP = -1,
		follow = true
	const find = (ms: number) => {
		let lo = 0,
			hi = wStart.length - 1,
			r = -1
		while (lo <= hi) {
			const m = (lo + hi) >> 1
			if (wStart[m] <= ms) {
				r = m
				lo = m + 1
			} else hi = m - 1
		}
		return r
	}
	const update = () => {
		const i = find(media.currentTime * 1000)
		if (i === curW) return
		if (curW >= 0) wEl[curW].classList.remove('on')
		curW = i
		if (i < 0) return
		wEl[i].classList.add('on')
		if (wPara[i] !== curP) {
			if (curP >= 0) paraEls[curP].classList.remove('cur')
			curP = wPara[i]
			paraEls[curP].classList.add('cur')
		}
		if (follow) {
			const r = wEl[i].getBoundingClientRect(),
				top = header.getBoundingClientRect().bottom
			if (r.top < top + 40 || r.bottom > innerHeight - 80)
				wEl[i].scrollIntoView({ block: 'center', behavior: 'smooth' })
		}
	}
	let raf = 0
	const loop = () => {
		update()
		raf = media.paused ? 0 : requestAnimationFrame(loop)
	}
	on(media, 'play', () => {
		if (!raf) raf = requestAnimationFrame(loop)
	})
	for (const ev of ['seeked', 'timeupdate', 'pause']) on(media, ev, update)

	const setFollow = (v: boolean) => {
		follow = v
		followBtn.style.display = v ? 'none' : 'block'
	}
	const stopFollow = () => {
		if (follow && !media.paused) setFollow(false)
	}
	on(window, 'wheel', stopFollow, { passive: true })
	on(window, 'touchmove', stopFollow, { passive: true })
	on(followBtn, 'click', () => {
		setFollow(true)
		curW = -2
		update()
	})

	const seekWord = (i: number) => {
		media.currentTime = wStart[i] / 1000
		setFollow(true)
		void media.play()
	}
	on(main, 'click', (e: MouseEvent) => {
		const target = e.target as HTMLElement
		const i = target.dataset.i
		if (i === undefined) return
		if (target.tagName === 'A') {
			e.preventDefault()
			history.replaceState(null, '', target.getAttribute('href'))
			seekWord(+i)
		} else if (getSelection()?.isCollapsed !== false) seekWord(+i)
	})

	// Controls
	on(
		back,
		'click',
		() => (media.currentTime = Math.max(0, media.currentTime - 10)),
	)
	on(fwd, 'click', () => (media.currentTime += 10))
	on(rate, 'change', () => (media.playbackRate = +rate.value))
	on(window, 'keydown', (e: KeyboardEvent) => {
		if (
			(e.target as HTMLElement).matches?.(
				'input,select,textarea,button,audio,video',
			) ||
			e.metaKey ||
			e.ctrlKey ||
			e.altKey
		)
			return
		if (e.key === ' ') {
			e.preventDefault()
			media.paused ? void media.play() : media.pause()
		} else if (e.key === 'ArrowLeft') {
			e.preventDefault()
			media.currentTime = Math.max(0, media.currentTime - 5)
		} else if (e.key === 'ArrowRight') {
			e.preventDefault()
			media.currentTime += 5
		}
	})

	// Search
	let hits: number[] = [],
		hitEls: HTMLElement[] = [],
		hi = -1,
		timer = 0
	const search = () => {
		hitEls.forEach((e) => e.classList.remove('hit'))
		hits = []
		hitEls = []
		hi = -1
		const s = q.value.trim().toLowerCase()
		if (s.length < 2) {
			count.textContent = ''
			return
		}
		paraText.forEach((txt, pi) => {
			for (let k = txt.indexOf(s); k >= 0; k = txt.indexOf(s, k + s.length)) {
				const end = k + s.length
				let first = -1
				for (const [a, b, wi] of paraOffs[pi]) {
					if (b > k && a < end) {
						wEl[wi].classList.add('hit')
						hitEls.push(wEl[wi])
						if (first < 0) first = wi
					}
				}
				if (first >= 0) hits.push(first)
			}
		})
		count.textContent = hits.length ? `${hits.length} found` : 'none'
	}
	const go = (d: number) => {
		if (!hits.length) return
		hi = (hi + d + hits.length) % hits.length
		setFollow(false)
		wEl[hits[hi]].scrollIntoView({ block: 'center', behavior: 'smooth' })
		count.textContent = `${hi + 1} / ${hits.length}`
	}
	on(q, 'input', () => {
		clearTimeout(timer)
		timer = window.setTimeout(search, 200)
	})
	on(q, 'keydown', (e: KeyboardEvent) => {
		if (e.key === 'Enter') {
			e.preventDefault()
			go(e.shiftKey ? -1 : 1)
		}
	})
	on(next, 'click', () => go(1))
	on(prev, 'click', () => go(-1))

	// Deep links: #t=754 (seconds) or #t=12:34
	const fromHash = () => {
		const m = /t=([\d:]+)/.exec(location.hash)
		if (!m) return
		const sec = m[1].split(':').reduce((a, x) => a * 60 + +x, 0)
		const seek = () => {
			media.currentTime = sec
			update()
			if (curW >= 0) wEl[curW].scrollIntoView({ block: 'center' })
		}
		media.readyState >= 1
			? seek()
			: on(media, 'loadedmetadata', seek, { once: true })
	}
	fromHash()
	on(window, 'hashchange', fromHash)

	const destroy = () => {
		ac.abort()
		clearTimeout(stallTimer)
		cancelAnimationFrame(raf)
		media.pause()
		media.removeAttribute('src')
		media.load()
		URL.revokeObjectURL(mediaUrl)
	}
	on(openAnother, 'click', () =>
		root.dispatchEvent(new CustomEvent('open-another')),
	)
	return destroy
}
