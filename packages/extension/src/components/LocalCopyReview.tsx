import { Clipboard, X } from 'lucide-react'
import { type ReactElement, useEffect, useRef, useState } from 'react'

import { useLocale } from '../lib/locale'

const lifetime = 60_000

// Never reopen a consumed offer after switching away from the live conversation.
// Only the timestamp is shared. Clipboard data never leaves this component.
let lastConsumed = 0

function fresh(at: number): boolean {
	const age = Date.now() - at
	return age >= 0 && age < lifetime
}

export function LocalCopyReview({ requestedAt }: { requestedAt: number }): ReactElement {
	return <Review key={requestedAt} at={requestedAt} />
}

type State = 'ready' | 'reading' | 'paste' | 'closed' | { text: string }

function Review({ at }: { at: number }) {
	const { t } = useLocale()
	const [state, setState] = useState<State>(() =>
		at > lastConsumed && fresh(at) ? 'ready' : 'closed'
	)
	const liveRef = useRef(false)

	function close() {
		liveRef.current = false
		lastConsumed = Math.max(at, lastConsumed)
		setState('closed')
	}

	useEffect(() => {
		liveRef.current = true
		const timer = window.setTimeout(
			() => {
				liveRef.current = false
				setState('closed')
			},
			Math.max(0, at + lifetime - Date.now())
		)
		return () => {
			liveRef.current = false
			window.clearTimeout(timer)
		}
	}, [at])

	function preview(text: string) {
		if (!liveRef.current || !fresh(at)) return
		setState(text.length <= 8192 && text.trim() ? { text } : 'paste')
	}

	return state === 'closed' ? null : (
		<section className="min-w-0 space-y-2 rounded-xl border p-3 text-message wrap-anywhere">
			<div className="flex items-start gap-2">
				<p className="flex-1 text-muted-foreground">
					{t(
						'The clipboard may hold old text. Its source is unverified. The preview stays on this device for up to one minute and is never sent to the model or saved in history.',
						'剪贴板可能仍有旧内容，来源未核实。仅在本机显示，最长 1 分钟，不发送给模型或写入历史。'
					)}
				</p>
				<button
					type="button"
					onClick={close}
					aria-label={t('Close clipboard review', '关闭剪贴板核对')}
					className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted"
				>
					<X className="size-4" />
				</button>
			</div>
			{typeof state === 'object' ? (
				<pre
					dir="auto"
					className="max-h-36 max-w-full overflow-y-auto whitespace-pre-wrap wrap-anywhere select-text"
				>
					{state.text}
				</pre>
			) : state === 'paste' ? (
				<label className="block">
					{t(
						'Could not read text. Paste up to 8,192 characters here.',
						'未读到可用文本。请在下方粘贴，最多 8192 个字符。'
					)}
					<textarea
						className="mt-1 block w-full resize-none rounded-lg border bg-transparent p-2"
						rows={2}
						autoComplete="off"
						spellCheck={false}
						value=""
						onChange={() => {}}
						onPaste={(event) => {
							event.preventDefault()
							event.stopPropagation()
							if (event.isTrusted && liveRef.current && fresh(at))
								preview(event.clipboardData.getData('text/plain'))
						}}
					/>
				</label>
			) : (
				<button
					type="button"
					className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2.5 py-1.5 font-medium text-brand-700 hover:bg-brand-100 dark:bg-brand-950 dark:text-brand-200"
					disabled={state === 'reading'}
					onClick={async (event) => {
						if (!event.isTrusted || !liveRef.current || at <= lastConsumed || !fresh(at)) return
						lastConsumed = at
						setState('reading')
						try {
							preview(await navigator.clipboard.readText())
						} catch {
							preview('')
						}
					}}
				>
					<Clipboard className="size-4" />
					{state === 'reading'
						? t('Reading…', '正在读取…')
						: t('Read clipboard once', '读取一次剪贴板')}
				</button>
			)}
		</section>
	)
}
