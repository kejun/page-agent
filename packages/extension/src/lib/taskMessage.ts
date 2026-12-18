import {
	invalidIndexStopped,
	loopStopped,
	pageChanged,
	pageChangedStopped,
	repeatWarning,
} from '../agent/actionGuard'
import { nativeMouseStatus } from './nativeMouseMessages'

const localAttempts = '对同一目标的 3 次本地尝试均未按下鼠标。'
const targetIssues: Record<string, string> = {
	'Multiple labels in this item. Choose a specific control.':
		'此项有多个文本标签，无法唯一确定目标。请选中具体控件。',
	'Target contains a separate control. Choose its own index.':
		'目标内还有独立控件，请使用该控件自己的编号。',
	'Click target is not ready. Observe again.': '目标控件尚未就绪，请重新查看页面。',
}

// Only translate status strings. Keep page labels and text excerpts verbatim.
const messages: Record<string, string> = {
	[nativeMouseStatus.disabled]:
		localAttempts + '原生鼠标兜底已关闭，可在「设置 → 高级设置」中开启。',
	[nativeMouseStatus.uncertain]:
		localAttempts + '原生鼠标操作的结果不确定，请核对页面，不要重复操作。',
	[nativeMouseStatus.stopped]:
		localAttempts + '原生鼠标操作已停止，请检查当前标签页、控件及调试权限。',
	'Native mouse fallback is off. No press was sent.':
		'原生鼠标兜底已关闭，未按下鼠标。可在「设置 → 高级设置」中开启。',
	'Native mouse outcome unknown. Verify the page before any further action.':
		'原生鼠标操作的结果不确定，请核对页面，避免重复操作。',
	'Native mouse stopped after 3 failed reveals. Check the active tab, target and debugger availability.':
		'连续 3 次模拟悬停后仍未显示，原生鼠标未能操作。请检查当前标签页、控件及调试权限。',

	[repeatWarning.slice('❌'.length).trim()]: '已跳过重复操作，未再次触发控件。',
	[pageChanged.slice('❌'.length).trim()]: '操作前页面已变化，已跳过本次操作。',
	['Error: ' + pageChangedStopped]: '操作前页面连续变化，已停止。请等页面稳定后再试。',
	['Error: ' + invalidIndexStopped]: '连续两次无法定位控件，已停止。请确认目标控件可见后再试。',
	'Step count exceeded maximum limit': '已达到设置的最大步数，任务未完成。',
	'Failed to input text: Error: Page changed before typing. Observe again.':
		'输入前页面已跳转，未写入文字。',
	'The control index is missing from the latest observation. No action was sent. Locate the control again.':
		'上次操作时页面或控件编号不匹配，未执行操作。',
	['Error: ' + loopStopped]: '页面没有进展，已停止重复操作。请核对当前页面后再试。',
	'InvokeError: Invalid JSON in model arguments. Expected a complete AgentOutput object.':
		'模型返回的操作参数不是有效的 JSON，本次未执行。',
	'InvokeError: Expected a JSON object with one AgentOutput.action.':
		'模型未返回有效的操作对象，本次未执行。',
	'Error: Cannot read the current page. Refresh the tab, check extension site access and try again.':
		'无法读取当前页面。请刷新该标签页，检查扩展的网站访问权限后重试。',
	'Error: Page unchanged after repeated waits. Check the page before retrying.':
		'连续等待 3 次后页面仍无变化，已停止。请检查页面是否加载完成，再决定是否重试。',
	'InvokeError: Missing AgentOutput.action. Check that the chat model supports tool calls.':
		'聊天模型未返回操作，请检查模型是否支持工具调用。',
	'InvokeError: Missing or ambiguous AgentOutput.action. Return exactly one action.':
		'模型返回的操作缺失或不明确，本次未执行。',
	'Checking tabs…': '正在检查标签页…',
	'Waiting for plan': '等待安排步骤',
	'Checking saved tasks…': '正在查找相似任务…',
	'Planning once for all tabs…': '正在安排操作步骤…',
	'Running in parallel': '正在处理页面…',
	'Loading source…': '正在加载页面…',
	Excerpt: '原文摘录',
	'Excerpt · truncated': '部分原文',
	Stopped: '已停止',
	'Stopped.': '已停止',
	'Not completed': '未完成',
	'Stopped. Already opened tabs remain available.': '已停止。打开的标签页已保留。',
	'Workflow stopped. Check the source page.': '任务已停止，请检查原页面。',
	'Describe a workflow in 1–2,000 characters.': '请输入 1 至 2,000 个字符的任务说明。',
	'Give each named tab exactly one task.': '请为每个指定的标签页说明一项任务。',
	'Choose 1–4 distinct web tabs.': '请选择 1 至 4 个不同的网页。',
	'A selected tab changed or is unavailable. Choose the tabs again.':
		'所选页面已变化或不可用，请重新选择。',
	'Start from an unpinned web tab or Chrome new tab.': '请先切换到未固定的网页或 Chrome 新标签页。',
	'Start from an unpinned web tab.': '请先切换到未固定的网页。',
	'Use two to four separate HTTP(S) site addresses without credentials or sensitive actions.':
		'请提供 2 至 4 个不同的网页地址，避免包含密码或敏感操作。',
	'Use distinct site addresses.': '请使用不同的网址。',
	'Use a unique exact tab title or hostname inside 「」.':
		'请在「」中填写能唯一确定标签页的完整标题或主机名。',
	'Choose 1–4 distinct, unpinned web tabs. Name them explicitly or use a dedicated window.':
		'请选择 1 至 4 个未固定的网页，也可以在指令中写明标签页标题。',
	'Expected a workflow with 1–6 supported steps.':
		'请用 1 至 6 步说明要打开、查找、展开或读取的内容。',
	'This link requires manual review.': '请先手动检查此链接。',
	'Reading an excerpt must be the final step.': '请把读取原文放在最后一步。',
	'Use a short text label as the workflow target.': '请用简短的页面文字指定目标。',
	'Choose 1–4 workflow instructions.': '请给出 1 至 4 条指令。',
	'Use short read-only workflow instructions without URLs.':
		'请简短说明要查看的内容，不要在操作步骤中加入网址。',
	'Configure a non-demo chat provider for workflow planning.':
		'请在设置中添加自己的聊天模型，或直接写明操作步骤。',
	'Set up a chat provider for this request or use exact steps.':
		'请设置聊天模型，或直接写明操作步骤。',
	'Use a chat base URL without credentials, query or fragment.':
		'请检查模型服务地址，去掉密码、查询参数和锚点。',
	'Workflow planning timed out.': '规划步骤超时，请稍后重试。',
	'Planner request failed or returned invalid JSON.': '未能获取操作步骤，请检查聊天模型设置。',
	'Planner did not return one complete answer.': '模型返回的步骤不完整，请简化任务。',
	'Planner did not return a JSON workflow.': '无法识别模型返回的步骤，请检查模型设置。',
	'Planner must return one plan per instruction.': '模型没有逐一安排任务，请简化指令。',
	'Only ordinary same-origin navigation is allowed. Review this link manually.':
		'此链接无法自动打开，请手动检查。',
	'Check the redirected destination before proceeding.': '页面发生跳转，请先核对新地址。',
	'Link changed. Inspect the source tab.': '链接已变化，请检查原页面。',
	'Tab operation timed out. Check the browser before retrying.': '操作超时，请先检查标签页。',
	'Tab closed or inaccessible.': '标签页已关闭或无法访问。',
	'Source tab changed or is not ready.': '原页面已变化或尚未加载完成。',
	'Destination changed or left the requested origin.': '目标地址已变化或跳转到了其他网站。',
	'Destination left the requested origin.': '页面已跳转到其他网站。',
	'Destination tab closed.': '目标标签页已关闭。',
	'Choose an HTTP(S) destination without credentials.': '请使用不含账号密码的网页地址。',
	'Tab creation was not confirmed. Check the browser before retrying.':
		'请先检查浏览器中是否已打开新标签页。',
	'Could not confirm the destination tab.': '无法确认目标标签页。',
	'Tab did not respond in time.': '标签页响应超时。',
	'Refresh this tab and retry.': '请刷新这个标签页后重试。',
	'Tab unavailable. Reload it or check site access.': '请刷新页面或检查扩展的网站访问权限。',
	'Opened in a background tab.': '已在后台标签页打开。',
	'Not confirmed. Check the tab before retrying.': '请先检查标签页，确认是否已打开。',
	'No readable text.': '页面上没有可读取的文字。',
	'No literal match in scanned text.': '在已读取的内容中没有找到指定文字。',
	'Could not verify the requested text.': '无法确认指定的原文。',
	'Invalid search term.': '请使用不超过 80 个字符的关键词。',
	'Enter a goal.': '请输入要查找的内容。',
	'Too many controls to check safely.': '页面选项过多，无法可靠定位。',
	'Multiple controls match this label.': '有多个同名选项，无法确定要操作哪一个。',
	'No exact label match.': '没有找到相同名称，请核对页面上的文字。',
	'No unique labels available.': '未找到名称唯一的选项。',
	'No unique control available.': '未找到唯一匹配的选项。',
	'Selected target changed.': '目标已变化，请重新查找。',
	'Tab changed or request expired. Refresh and retry.': '页面已变化或请求已过期，请刷新后重试。',
	'Target changed or expired. Find it again.': '目标已变化或过期，请重新查找。',
	'Could not verify the expanded section.': '无法确认内容是否已展开。',
	'Could not confirm expansion.': '无法确认内容是否已展开。',
	'Tab changed while waiting for text.': '等待读取时页面发生了变化。',
	'Could not inspect this page.': '无法读取此页，请检查网站访问权限。',
	'Jev abstained. Use the exact page label.': 'Jev 没有找到可靠匹配，请使用页面上的原文。',
	'Jev decision timed out.': 'Jev 匹配超时，请稍后重试。',
	'Jev decision failed.': 'Jev 匹配失败，请检查密钥或使用页面上的原文。',
	'Invalid Jev key or decision goal.': '请检查 Jev 密钥和查找内容。',
}

const actions: Record<string, string> = { Find: '查找', Read: '读取', Open: '打开', Expand: '展开' }

// Older history entries recorded only hover failures. Settlement can append
// further text about dialogs or copy controls to either version of the notice.
export function nativeMouseUsed(output?: string): boolean {
	return (
		!!output &&
		(output.includes(nativeMouseStatus.used) ||
			output.includes('Native mouse used after 3 failed reveals.'))
	)
}

export function taskMessage(message: string, zh: boolean): string {
	if (!zh) return message
	const invalid = /^Invalid control index \[(\d+)\]\./.exec(message)
	if (invalid) return `当前页面无法定位控件 [${invalid[1]}]，未执行操作。`
	if (message.includes(nativeMouseStatus.used))
		return message.replace(
			nativeMouseStatus.used,
			localAttempts + '已使用原生鼠标，请核对页面结果。'
		)
	const fail = /^Failed to (?:click|hover) element: Error: (.*)$/.exec(message)?.[1]
	const reason = fail ?? message
	const options = / Available indexes: (\[\d+\](?:, \[\d+\])*)\.$/.exec(reason)
	const cause = options ? reason.slice(0, options.index) : reason
	if (Object.hasOwn(targetIssues, cause))
		return targetIssues[cause] + (options ? ` 可用编号为 ${options[1]}。` : '')
	if (fail) {
		if (fail.startsWith('Activation observed during hover.'))
			return '悬停时已检测到按下或点击，未追加点击。请核对页面结果。'
		if (fail.startsWith('Click target is still transparent.'))
			return '模拟悬停后控件仍未显示，未触发点击。请在任务停止后，把鼠标移到对应区域，查看是否出现该控件。'
		if (fail === 'Click target is not visible')
			return '控件在操作前变为不可见，未触发点击。请检查当前弹窗或展开状态。'
		if (fail.startsWith('Click target is covered'))
			return '控件被遮挡或不在可见区域，未触发点击。请检查当前弹窗。'
		if (fail === 'Click target is disabled') return '控件已禁用，未触发点击。'
		if (fail.startsWith('Target contains a separate control.'))
			return '目标内还有独立控件，请使用该控件自己的编号。'
		if (fail.startsWith('Button is busy.')) return '按钮正在加载，已暂停本次操作。'
		if (fail.startsWith('Click target changed') || fail === 'Click target is detached')
			return '操作过程中控件发生变化。请先核对页面结果，避免重复操作。'
	}
	if (Object.hasOwn(messages, message)) return messages[message]
	const done = /^(\d+) of (\d+) workflows completed$/.exec(message)
	if (done) return `已完成 ${done[1]}/${done[2]} 项任务`
	const error = /^Planner request failed \(HTTP (\d{3})\)\.$/.exec(message)
	if (error) return `聊天模型请求失败（HTTP ${error[1]}）`
	const step = /^(Find|Read|Open|Expand) (.+)$/u.exec(message)
	return step ? `${actions[step[1]]} ${step[2]}` : message
}
