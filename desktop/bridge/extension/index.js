const vscode = require('vscode')
const {realpathSync} = require('node:fs')

exports.activate = context => {
  context.subscriptions.push(vscode.window.registerUriHandler({
    async handleUri(uri) {
      const trae = uri.path === '/trae' && ['trae-cn','trae'].includes(uri.scheme)
      if (!trae && uri.path !== '/open') return
      const params = new URLSearchParams(uri.query)
      const id = params.get('id')
      if (!id || (trae ? !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id) : !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) return
      try {
        const path = Buffer.from(params.get('root') || '', 'base64url').toString()
        if (!path.startsWith('/') || !vscode.workspace.workspaceFolders?.some(folder =>
          folder.uri.scheme === 'file' && realpathSync(folder.uri.fsPath) === realpathSync(path))) {
          vscode.window.showWarningMessage('AI Session Hub：项目不匹配，请聚焦对应项目窗口后重试。')
          return
        }
        if (trae) {
          if (id === 'new') {
            const query = Buffer.from(params.get('draft') || '', 'base64url').toString()
            if (!query || query.length > 8192) throw Error()
            await vscode.commands.executeCommand('workbench.action.chat.icube.open',
              {keepOpen:true,query,addToChat:true,newChat:true})
          } else {
            // Let Trae validate the local session against its active account.
            const userId = (await vscode.commands.executeCommand('icube.common.getUserInfo'))?.userId
            if (!userId) throw Error()
            const params = new URLSearchParams({version:'1',u:userId,
              app_id:'6eefa01c-1036-4c7e-9ca5-d891f63bfcd8',session_id:id})
            const link = vscode.Uri.parse(uri.scheme+'://trae.ai-ide/analytics/open-session?'+params)
            await vscode.commands.executeCommand('workbench.action.openStatisticSessionLink',link)
          }
          return
        }
        const commands = await vscode.commands.getCommands(true)
        if (commands.includes('composer.openComposer')) {
          await vscode.commands.executeCommand('composer.openComposer', id)
        } else if (commands.includes('glass.openAgentById')) {
          if (!await vscode.commands.executeCommand('glass.openAgentById',id)) throw Error()
        } else throw Error()
      } catch {
        vscode.window.showErrorMessage('AI Session Hub：无法打开该本地聊天，请检查会话是否仍存在，或使用新建对话。')
      }
    }
  }))
}
