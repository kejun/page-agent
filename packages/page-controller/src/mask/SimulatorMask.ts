import { Motion } from 'ai-motion'

import { isPageDark } from './checkDarkMode'

import styles from './SimulatorMask.module.css'
import cursorStyles from './cursor.module.css'

export class SimulatorMask extends EventTarget {
	shown: boolean = false
	wrapper = document.createElement('div')
	motion: Motion | null = null

	#disposed = false
	#hover?: AbortController
	#hideTimer?: number
	#frame?: number

	#cursor = document.createElement('div')

	#currentCursorX = 0
	#currentCursorY = 0

	#targetCursorX = 0
	#targetCursorY = 0

	constructor() {
		super()

		this.wrapper.id = 'page-agent-runtime_simulator-mask'
		this.wrapper.className = styles.wrapper
		this.wrapper.setAttribute('data-browser-use-ignore', 'true')
		this.wrapper.setAttribute('data-page-agent-ignore', 'true')

		try {
			const motion = new Motion({
				mode: isPageDark() ? 'dark' : 'light',
				styles: { position: 'absolute', inset: '0' },
			})
			this.motion = motion
			this.wrapper.appendChild(motion.element)
			motion.autoResize(this.wrapper)
		} catch (e) {
			console.warn('[SimulatorMask] Motion overlay unavailable:', e)
		}

		// Capture all mouse, keyboard, and wheel events
		this.wrapper.addEventListener('click', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})
		this.wrapper.addEventListener('mousedown', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})
		this.wrapper.addEventListener('mouseup', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})
		this.wrapper.addEventListener('mousemove', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})
		this.wrapper.addEventListener('wheel', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})
		this.wrapper.addEventListener('keydown', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})
		this.wrapper.addEventListener('keyup', (e) => {
			e.stopPropagation()
			e.preventDefault()
		})

		// Create AI cursor
		this.#createCursor()
		// this.show()

		document.body.appendChild(this.wrapper)

		// global events
		// @note Mask should be isolated from the rest of the code.
		// Global events are easier to manage and cleanup.

		const movePointerToListener = (event: Event) => {
			const { x, y } = (event as CustomEvent).detail
			this.setCursorPosition(x, y)
		}
		const clickPointerListener = () => {
			this.triggerClickAnimation()
		}
		const enablePassThroughListener = () => {
			this.wrapper.style.pointerEvents = 'none'
			this.#hover?.abort()
		}
		const disablePassThroughListener = () => {
			this.wrapper.style.pointerEvents = 'auto'
		}

		window.addEventListener('PageAgent::MovePointerTo', movePointerToListener)
		window.addEventListener('PageAgent::ClickPointer', clickPointerListener)
		window.addEventListener('PageAgent::EnablePassThrough', enablePassThroughListener)
		window.addEventListener('PageAgent::DisablePassThrough', disablePassThroughListener)

		this.addEventListener('dispose', () => {
			window.removeEventListener('PageAgent::MovePointerTo', movePointerToListener)
			window.removeEventListener('PageAgent::ClickPointer', clickPointerListener)
			window.removeEventListener('PageAgent::EnablePassThrough', enablePassThroughListener)
			window.removeEventListener('PageAgent::DisablePassThrough', disablePassThroughListener)
		})
	}

	#createCursor() {
		this.#cursor.className = cursorStyles.cursor

		// Create ripple effect container
		const rippleContainer = document.createElement('div')
		rippleContainer.className = cursorStyles.cursorRipple
		this.#cursor.appendChild(rippleContainer)

		// Create filling layer
		const fillingLayer = document.createElement('div')
		fillingLayer.className = cursorStyles.cursorFilling
		this.#cursor.appendChild(fillingLayer)

		// Create border layer
		const borderLayer = document.createElement('div')
		borderLayer.className = cursorStyles.cursorBorder
		this.#cursor.appendChild(borderLayer)

		this.wrapper.appendChild(this.#cursor)
	}

	#scheduleMovement() {
		if (!this.shown || this.#disposed || this.#frame !== undefined) return
		if (
			this.#currentCursorX === this.#targetCursorX &&
			this.#currentCursorY === this.#targetCursorY
		)
			return
		this.#frame = requestAnimationFrame(() => {
			this.#frame = undefined
			this.#moveCursorToTarget()
		})
	}

	#moveCursorToTarget() {
		if (this.#disposed || !this.shown) return

		const newX = this.#currentCursorX + (this.#targetCursorX - this.#currentCursorX) * 0.2
		const newY = this.#currentCursorY + (this.#targetCursorY - this.#currentCursorY) * 0.2

		const xDistance = Math.abs(newX - this.#targetCursorX)
		if (xDistance > 0) {
			if (xDistance < 2) {
				this.#currentCursorX = this.#targetCursorX
			} else {
				this.#currentCursorX = newX
			}
			this.#cursor.style.left = `${this.#currentCursorX}px`
		}

		const yDistance = Math.abs(newY - this.#targetCursorY)
		if (yDistance > 0) {
			if (yDistance < 2) {
				this.#currentCursorY = this.#targetCursorY
			} else {
				this.#currentCursorY = newY
			}
			this.#cursor.style.top = `${this.#currentCursorY}px`
		}

		this.#scheduleMovement()
	}

	setCursorPosition(x: number, y: number) {
		if (this.#disposed) return

		this.#targetCursorX = x
		this.#targetCursorY = y
		this.#scheduleMovement()
	}

	triggerClickAnimation() {
		if (this.#disposed) return

		this.#cursor.classList.remove(cursorStyles.clicking)
		// Force reflow to restart animation
		this.#cursor.getBoundingClientRect()
		this.#cursor.classList.add(cursorStyles.clicking)
	}

	show() {
		if (this.shown || this.#disposed) return

		window.clearTimeout(this.#hideTimer)
		this.shown = true
		this.motion?.start()
		this.motion?.fadeIn()

		this.wrapper.classList.add(styles.visible)

		// Initialize cursor position
		this.#currentCursorX = window.innerWidth / 2
		this.#currentCursorY = window.innerHeight / 2
		this.#targetCursorX = this.#currentCursorX
		this.#targetCursorY = this.#currentCursorY
		this.#cursor.style.left = `${this.#currentCursorX}px`
		this.#cursor.style.top = `${this.#currentCursorY}px`
	}

	// A full-screen hit target would cancel CSS :hover before the next snapshot.
	// Exclude only the stationary pointer from the mask and consume input there.
	// Restore the mask on movement, timeout, tab loss or the next action.
	holdHover(x: number, y: number) {
		if (!this.shown || this.#disposed || !Number.isFinite(x) || !Number.isFinite(y)) return
		this.#hover?.abort()
		const controller = new AbortController()
		this.#hover = controller
		const { signal } = controller
		const release = () => controller.abort()
		const timeout = window.setTimeout(release, 15000)
		signal.addEventListener(
			'abort',
			() => {
				window.clearTimeout(timeout)
				this.wrapper.style.clipPath = ''
				this.#hover = undefined
			},
			{ once: true }
		)
		const opts = { signal, capture: true, passive: false }
		for (const type of ['blur', 'pagehide', 'resize', 'scroll']) {
			window.addEventListener(type, release, opts)
		}
		window.addEventListener(
			'pointermove',
			(e) => {
				if (Math.abs(e.clientX - x) > 1 || Math.abs(e.clientY - y) > 1) release()
			},
			opts
		)
		const block = (event: Event) => {
			if (event.target instanceof Node && this.wrapper.contains(event.target)) return
			// Preserve unrelated keyboard and programmatic clicks elsewhere.
			if (
				event instanceof MouseEvent &&
				(Math.abs(event.clientX - x) > 2 || Math.abs(event.clientY - y) > 2)
			)
				return
			event.preventDefault()
			event.stopImmediatePropagation()
			release()
		}
		for (const type of [
			'pointerdown',
			'mousedown',
			'touchstart',
			'click',
			'contextmenu',
			'wheel',
		]) {
			window.addEventListener(type, block, opts)
		}
		const left = Math.floor(x) - 1
		const top = Math.floor(y) - 1
		const corners = [
			[left, top],
			[left + 3, top],
			[left + 3, top + 3],
			[left, top + 3],
			[left, top],
		]
			.map(([a, b]) => a + 'px ' + b + 'px')
			.join(',')
		this.wrapper.style.clipPath = 'polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,' + corners + ')'
	}

	hide() {
		if (!this.shown || this.#disposed) return

		this.#hover?.abort()
		this.shown = false
		this.motion?.fadeOut()
		this.motion?.pause()

		this.#cursor.classList.remove(cursorStyles.clicking)

		this.#hideTimer = window.setTimeout(() => {
			this.wrapper.classList.remove(styles.visible)
		}, 800) // Match the animation duration
	}

	dispose() {
		this.#hover?.abort()
		this.#disposed = true
		window.clearTimeout(this.#hideTimer)
		if (this.#frame !== undefined) cancelAnimationFrame(this.#frame)
		this.motion?.dispose()
		this.wrapper.remove()
		this.dispatchEvent(new Event('dispose'))
	}
}
