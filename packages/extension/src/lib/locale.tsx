import { type ReactNode, createContext, use, useEffect } from 'react'

export type Translate = (english: string, chinese: string) => string
const system = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language)
const LocaleContext = createContext(system)
const english: Translate = (en) => en
const chinese: Translate = (_, zh) => zh

export function LocaleProvider({ language, children }: { language?: string; children: ReactNode }) {
	const zh = language ? language.startsWith('zh') : system
	useEffect(() => {
		document.documentElement.lang = zh ? 'zh-CN' : 'en'
	}, [zh])
	return <LocaleContext value={zh}>{children}</LocaleContext>
}

export function useLocale() {
	const zh = use(LocaleContext)
	return { zh, t: zh ? chinese : english }
}
