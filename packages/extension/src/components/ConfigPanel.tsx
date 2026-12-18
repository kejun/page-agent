import {
	ArrowLeft,
	Bot,
	Check,
	ChevronDown,
	Copy,
	ExternalLink,
	Eye,
	EyeOff,
	Loader2,
	SlidersHorizontal,
	Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { isTestingEndpoint } from '@/agent/constants'
import { type JevSettings, normalizeJevSettings } from '@/agent/jevSettings'
import { supportsParallelReads } from '@/agent/parallel/readTabs'
import {
	type ExtConfig,
	type LanguagePreference,
	messageFontSizes,
	resolveMessageFontSize,
} from '@/agent/useAgent'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useLocale } from '@/lib/locale'

import { useNativeMouseSetting } from './useNativeMouseSetting'

interface ConfigPanelProps {
	config: ExtConfig
	jev: JevSettings
	jevError?: string
	onSave: (config: ExtConfig, acceleration: JevSettings) => Promise<void>
	onClose: () => void
	onClear: () => void
}
const fieldStyle = 'text-[13px] h-9 rounded-lg shadow-none'
const muted = 'text-xs leading-relaxed text-muted-foreground'
const labelStyle = 'block text-xs font-medium mb-1.5'

function Secret({
	id,
	label,
	value,
	change,
	placeholder,
	readOnly = false,
}: {
	id: string
	label: string
	value: string
	change?: (v: string) => void
	placeholder?: string
	readOnly?: boolean
}) {
	const { t } = useLocale()
	const [visible, setVisible] = useState(false)
	return (
		<div>
			<label htmlFor={id} className={labelStyle}>
				{label}
			</label>
			<div className="relative">
				<Input
					id={id}
					autoCapitalize="none"
					placeholder={placeholder}
					autoComplete="off"
					spellCheck={false}
					type={visible ? 'text' : 'password'}
					value={value}
					readOnly={readOnly}
					onChange={(e) => change?.(e.target.value)}
					className={fieldStyle + ' pr-10'}
				/>
				<Button
					type="button"
					className="absolute right-1 top-0.5 text-muted-foreground"
					variant="ghost"
					size="icon-sm"
					aria-label={(visible ? t('Hide ', '隐藏') : t('Show ', '显示')) + label}
					aria-pressed={visible}
					onClick={() => setVisible(!visible)}
				>
					{visible ? <EyeOff /> : <Eye />}
				</Button>
			</div>
		</div>
	)
}

function Connections() {
	const { t } = useLocale()
	const [token, setToken] = useState('')
	const [copied, setCopied] = useState(false)
	useEffect(() => {
		const update = (value: unknown) => setToken(typeof value === 'string' ? value : '')
		const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
			if (area === 'local' && changes.PageAgentExtUserAuthToken)
				update(changes.PageAgentExtUserAuthToken.newValue)
		}
		chrome.storage.onChanged.addListener(listener)
		void chrome.storage.local
			.get('PageAgentExtUserAuthToken')
			.then((r) => update(r.PageAgentExtUserAuthToken))
		return () => chrome.storage.onChanged.removeListener(listener)
	}, [])
	return (
		<div className="space-y-2 border-t pt-4">
			<Secret
				id="user-auth-token"
				label={t('User auth token', '网站授权令牌')}
				value={token}
				readOnly
			/>
			<p className={muted}>
				{t(
					'Share only with trusted websites that should control this extension.',
					'令牌允许网站调用扩展，只提供给你信任的网站。'
				)}
			</p>
			<div className="flex items-center justify-between gap-1">
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={!token}
					className="text-xs"
					onClick={async () => {
						await navigator.clipboard.writeText(token)
						setCopied(true)
					}}
				>
					{copied ? <Check /> : <Copy />}
					{copied ? t('Copied', '已复制') : t('Copy token', '复制令牌')}
				</Button>
				<a
					href="/hub.html"
					target="_blank"
					rel="noopener noreferrer"
					className="inline-flex items-center gap-1 text-xs"
				>
					{t('Manage Hub', '管理连接')}
					<ExternalLink className="size-3.5" />
				</a>
			</div>
		</div>
	)
}

function Option({
	label,
	description,
	checked,
	onChange,
	disabled,
}: {
	label: string
	description?: string
	checked: boolean
	onChange: (value: boolean) => void
	disabled?: boolean
}) {
	return (
		<div className="space-y-1">
			<label className="flex items-center justify-between gap-3 text-[13px]">
				{label}
				<Switch
					aria-label={label}
					checked={checked}
					onCheckedChange={onChange}
					disabled={disabled}
				/>
			</label>
			{description && <p className={muted}>{description}</p>}
		</div>
	)
}

export function ConfigPanel({ config, jev, jevError, onSave, onClose, onClear }: ConfigPanelProps) {
	const { t } = useLocale()
	const [draft, setDraft] = useState(config)
	// Draft edits belong to the snapshot they were made against. Never restore
	// a credential that was removed in another window while this form was open.
	const [edit, setEdit] = useState<{ base: JevSettings; value: JevSettings }>()
	const acc = edit?.base === jev ? edit.value : jev
	const setAcc = (value: JevSettings) => setEdit({ base: jev, value })
	const [keyEdited, setKeyEdited] = useState(false)
	const [advanced, setAdvanced] = useState(false)
	const nativeMouse = useNativeMouseSetting()
	const [saving, setSaving] = useState(false)
	const [cleared, setCleared] = useState(false)
	const [error, setError] = useState('')
	const patch = (value: Partial<ExtConfig>) => setDraft((prev) => ({ ...prev, ...value }))
	const custom = supportsParallelReads(draft.baseURL)
	async function save() {
		if (saving) return
		setError('')
		let acceleration
		try {
			acceleration = normalizeJevSettings(acc)
		} catch {
			setError(
				t(
					'Check the TypeSafe API key. It cannot contain spaces.',
					'请检查 TypeSafe 密钥格式，密钥中不能包含空格。'
				)
			)
			return
		}
		if (!draft.model.trim() || !draft.baseURL.trim()) {
			setError(t('Enter a model name and base URL.', '请输入模型名称和 API 地址。'))
			return
		}
		const endpoint = URL.parse(draft.baseURL)
		if (
			!endpoint ||
			!['http:', 'https:'].includes(endpoint.protocol) ||
			endpoint.username ||
			endpoint.password
		) {
			setError(
				t(
					'Use an HTTP or HTTPS base URL without embedded credentials.',
					'请填写不含账号密码的 HTTP 或 HTTPS 地址。'
				)
			)
			return
		}
		if (!keyEdited && draft.apiKey && endpoint.origin !== URL.parse(config.baseURL)?.origin) {
			setError(
				t(
					'Provider changed. Re-enter or clear the chat API key before saving.',
					'服务地址已更换，请重新填写或清空聊天模型密钥后保存。'
				)
			)
			return
		}
		setSaving(true)
		try {
			await nativeMouse.save()
			await onSave(
				{
					...draft,
					baseURL: draft.baseURL.trim(),
					model: draft.model.trim(),
					apiKey: draft.apiKey?.trim() || undefined,
					parallelReads: custom && !!draft.parallelReads,
					systemInstruction: draft.systemInstruction?.trim() || undefined,
				},
				acceleration
			)
		} catch {
			setError(
				t(
					'Could not save all settings. Check the values and try again.',
					'部分设置未保存，请检查后重试。'
				)
			)
		} finally {
			setSaving(false)
		}
	}
	return (
		<form
			className="flex h-dvh flex-col"
			onSubmit={(event) => {
				event.preventDefault()
				void save()
			}}
		>
			<header className="flex items-center gap-2 border-b px-3 py-2.5">
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					aria-label={t('Back', '返回')}
					onClick={onClose}
					disabled={saving}
				>
					<ArrowLeft />
				</Button>
				<h1 className="text-[15px] font-semibold">{t('Settings', '设置')}</h1>
			</header>
			<div className="relative min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto max-w-xl px-5">
					<section className="space-y-3 border-b py-5">
						<h2 className="flex items-center gap-2 text-[14px] font-semibold">
							<Bot className="size-[18px] text-brand" />
							{t('Chat model', '聊天模型')}
						</h2>
						<div>
							<label htmlFor="base-url" className={labelStyle}>
								{t('Base URL', 'API 地址')}
							</label>
							<Input
								id="base-url"
								required
								placeholder="https://api.openai.com/v1"
								value={draft.baseURL}
								onChange={(e) => patch({ baseURL: e.target.value })}
								className={fieldStyle}
							/>
						</div>
						<div>
							<label htmlFor="model" className={labelStyle}>
								{t('Model', '模型名称')}
							</label>
							<Input
								id="model"
								required
								value={draft.model}
								onChange={(e) => patch({ model: e.target.value })}
								className={fieldStyle}
							/>
						</div>
						<Secret
							id="api-key"
							label={t('API key', 'API 密钥')}
							value={draft.apiKey ?? ''}
							change={(apiKey) => {
								setKeyEdited(true)
								patch({ apiKey })
							}}
							placeholder={isTestingEndpoint(draft.baseURL) ? t('Optional', '选填') : undefined}
						/>
						{isTestingEndpoint(draft.baseURL) && (
							<p className={muted}>
								{t('The demo service may receive page content. ', '演示服务可能接收页面内容。')}
								<a
									target="_blank"
									rel="noopener noreferrer"
									href="https://github.com/alibaba/page-agent/blob/main/docs/terms-and-privacy.md"
									className="underline underline-offset-2"
								>
									{t('Terms & privacy', '条款与隐私')}
								</a>
							</p>
						)}
					</section>
					<section className="space-y-3 border-b py-5">
						<div className="flex items-center justify-between gap-2">
							<h2 className="flex items-center gap-2 text-[14px] font-semibold">
								<Zap className="size-[18px] text-brand" />
								{t('Jev acceleration', 'Jev 加速')}
							</h2>
							<Switch
								aria-label={t('Jev acceleration', 'Jev 加速')}
								checked={acc.enabled}
								onCheckedChange={(enabled) => setAcc({ ...acc, enabled })}
							/>
						</div>
						{jevError && (
							<p role="alert" className="text-xs text-amber-600">
								{t(jevError, '无法读取 Jev 配置，已暂时关闭。请重新保存。')}
							</p>
						)}
						<p className={muted}>
							{acc.enabled
								? t(
										'When local matching misses, Jev can find a control by meaning.',
										'本地没找到同名控件时，Jev 可以根据含义匹配。'
									)
								: t(
										'Off. No requests will be sent to TypeSafe.',
										'已关闭，不会向 TypeSafe 发送请求。'
									)}
						</p>
						{(acc.enabled || acc.apiKey) && (
							<>
								<Secret
									id="jev-api-key"
									label={t('TypeSafe API key', 'TypeSafe API 密钥')}
									value={acc.apiKey}
									change={(apiKey) =>
										setAcc({ ...acc, apiKey, matchTasks: apiKey === acc.apiKey && acc.matchTasks })
									}
									placeholder={t(
										'Optional · local matching without a key',
										'选填，留空只用本地匹配'
									)}
								/>
								<p className={muted}>
									{t(
										'Saved on this device. With a key, Jev can receive step goals and short page labels.',
										'密钥保存在此设备。启用并填入密钥后，TypeSafe 可能收到步骤目标和候选控件名称。'
									)}
								</p>
								{acc.apiKey && (
									<button
										type="button"
										className="text-xs font-medium text-brand dark:text-brand-300"
										onClick={() => setAcc({ ...acc, apiKey: '', matchTasks: false })}
									>
										{t('Remove key', '移除密钥')}
									</button>
								)}
							</>
						)}
						{acc.enabled && !!acc.apiKey.trim() && (
							<div>
								<label className="flex items-center gap-2 text-[13px] font-medium">
									<input
										className="size-3.5"
										type="checkbox"
										checked={acc.matchTasks}
										onChange={(e) => setAcc({ ...acc, matchTasks: e.target.checked })}
									/>
									{t('Match saved tasks with Jev', '用 Jev 匹配相似任务')}
								</label>
								<p className={muted + ' mt-1 ml-5'}>
									{t(
										'Also share eligible new and past instructions with TypeSafe to reuse successful steps.',
										'将符合条件的新旧指令发给 TypeSafe，以便复用成功步骤。'
									)}
								</p>
							</div>
						)}
					</section>
					<div className="flex items-center justify-between gap-3 border-b py-4">
						<label className="text-[13px] font-medium" htmlFor="language">
							{t('Interface & responses', '界面与回复语言')}
						</label>
						<select
							id="language"
							className="rounded-lg border bg-card px-2 py-1.5 text-[13px]"
							value={draft.language ?? ''}
							onChange={(e) =>
								patch({ language: (e.target.value || undefined) as LanguagePreference })
							}
						>
							<option value="">{t('System', '跟随系统')}</option>
							<option value="en-US">English</option>
							<option value="zh-CN">中文</option>
						</select>
					</div>
					<div className="space-y-2.5 border-b py-4">
						<div className="flex items-center justify-between gap-3">
							<label className="text-[13px] font-medium" htmlFor="message-font-size">
								{t('Message font size', '消息字号')}
							</label>
							<select
								id="message-font-size"
								aria-describedby="message-font-preview"
								className="rounded-lg border bg-card px-2 py-1.5 text-[13px]"
								value={draft.messageFontSize ?? 14}
								onChange={(e) =>
									patch({ messageFontSize: resolveMessageFontSize(Number(e.target.value)) })
								}
							>
								{messageFontSizes.map((size) => (
									<option key={size} value={size}>
										{size} px
									</option>
								))}
							</select>
						</div>
						<p
							id="message-font-preview"
							className="rounded-lg bg-muted px-3 py-2 text-message wrap-anywhere"
							style={{ fontSize: draft.messageFontSize }}
						>
							{t(
								'Preview your messages and replies at this size.',
								'预览聊天消息和历史记录的显示效果。'
							)}
						</p>
					</div>
					<button
						type="button"
						onClick={() => setAdvanced(!advanced)}
						aria-expanded={advanced}
						className="flex w-full items-center gap-2 py-4 text-[13px] font-medium"
					>
						<SlidersHorizontal className="size-4" />
						{t('Advanced', '高级设置')}
						<ChevronDown className={'ml-auto size-4 ' + (advanced ? 'rotate-180' : '')} />
					</button>
					{advanced && (
						<div className="space-y-4 pb-5">
							<Option
								label={t('Fast clicks', '快速点击')}
								description={t(
									'Shorten waits after clicks. Slow pages may still be loading.',
									'缩短点击后的等待时间。部分网页可能尚未更新完成。'
								)}
								checked={!!draft.fastClicks}
								onChange={(fastClicks) => patch({ fastClicks })}
							/>
							<Option
								label={t('Native mouse fallback', '原生鼠标兜底')}
								description={
									nativeMouse.error
										? t(
												'Could not load this setting. Reopen Settings to try again.',
												'此项读取失败，请重新打开设置。'
											)
										: t(
												'If 3 local attempts to reveal or locate the same target fail before a press, Chrome’s debugger can send native input. Ambiguous targets and prior presses are never retried.',
												'按下鼠标前，若本地连续 3 次无法显示或定位同一目标，可通过 Chrome 调试器操作。目标有歧义时不按下，已按下时不重试。'
											)
								}
								checked={nativeMouse.enabled}
								onChange={nativeMouse.change}
								disabled={!nativeMouse.ready || saving}
							/>
							<Option
								label={t('Let chat read multiple tabs', '允许聊天模型同时读取多个页面')}
								description={
									custom
										? t(
												'Send excerpts from 2–4 tracked tabs to your provider and keep them in chat history.',
												'将 2–4 个任务页面的摘录发给聊天模型，并保存在历史记录中。'
											)
										: t(
												'Requires your own provider. Local multi-tab tasks work without this.',
												'需要自有模型服务。本地多页操作无需开启此项。'
											)
								}
								checked={!!draft.parallelReads && custom}
								onChange={(parallelReads) => patch({ parallelReads })}
								disabled={!custom}
							/>
							<div className="flex items-center justify-between gap-3 text-[13px]">
								<label htmlFor="max-steps">{t('Maximum steps', '最大步骤数')}</label>
								<Input
									id="max-steps"
									type="number"
									min={1}
									max={200}
									placeholder="40"
									className="h-8 w-24 text-xs"
									value={draft.maxSteps ?? ''}
									onChange={(e) =>
										patch({ maxSteps: e.target.value ? Number(e.target.value) : undefined })
									}
								/>
							</div>
							<div>
								<label className={labelStyle} htmlFor="instructions">
									{t('System instruction', '系统指令')}
								</label>
								<textarea
									id="instructions"
									className="w-full rounded-lg border p-2 text-xs"
									rows={3}
									value={draft.systemInstruction ?? ''}
									onChange={(e) => patch({ systemInstruction: e.target.value })}
								/>
							</div>
							<Option
								label={t('Disable named tool choice', '禁用指定工具调用')}
								checked={!!draft.disableNamedToolChoice}
								onChange={(disableNamedToolChoice) => patch({ disableNamedToolChoice })}
							/>
							<Option
								label={t('Read llms.txt', '读取 llms.txt')}
								checked={!!draft.experimentalLlmsTxt}
								onChange={(experimentalLlmsTxt) => patch({ experimentalLlmsTxt })}
							/>
							<div className="flex items-center justify-between gap-3 text-[13px]">
								<span>{t('Remembered steps', '已记住的操作步骤')}</span>
								<Button
									size="sm"
									variant="outline"
									type="button"
									className="text-xs"
									disabled={cleared}
									onClick={() => {
										onClear()
										setCleared(true)
									}}
								>
									{cleared ? t('Cleared', '已清空') : t('Clear now', '立即清空')}
								</Button>
							</div>
							<Connections />
							<div className="flex justify-between gap-3 text-xs text-muted-foreground">
								<span>Page Agent · {__VERSION__}</span>
								<a
									target="_blank"
									rel="noopener noreferrer"
									href="https://github.com/kejun/page-agent/tree/feat/parallel-jev"
									className="underline"
								>
									{t('Source code', '源代码')}
								</a>
							</div>
						</div>
					)}
				</div>
			</div>
			<footer className="space-y-2 border-t bg-background p-3.5">
				{error && (
					<p role="alert" className="text-xs text-destructive">
						{error}
					</p>
				)}
				<div className="mx-auto flex max-w-xl gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={onClose}
						disabled={saving}
						className="flex-1 rounded-xl text-[13px]"
					>
						{t('Cancel', '取消')}
					</Button>
					<Button type="submit" disabled={saving} className="flex-1 rounded-xl text-[13px]">
						{saving ? <Loader2 className="animate-spin" /> : t('Save', '保存')}
					</Button>
				</div>
			</footer>
		</form>
	)
}
