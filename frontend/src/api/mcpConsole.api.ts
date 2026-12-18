import { get, post, put, deleteMethod, generateApiParameters } from '@/common/api'

export interface McpTool {
  id: string
  name: string
  description?: string
  enabled: boolean
}
export interface McpServer {
  id: string
  name: string
  url: string
  tools: McpTool[]
}
export interface SaveMcpServer {
  id?: string
  name: string
  url: string
  key?: string
}
const base = '/api/v1/frontend/admin/mcp-servers'
export const getMcpConsoleStatus = () =>
  get<{ enabled: boolean }>(generateApiParameters(`${base}/status`))
export const listMcpServers = () => get<McpServer[]>(generateApiParameters(base))
export const saveMcpServer = ({ id, ...input }: SaveMcpServer) =>
  id
    ? put(generateApiParameters(`${base}/${encodeURIComponent(id)}`, input))
    : post({ ...generateApiParameters(base), data: input })
export const removeMcpServer = (id: string) =>
  deleteMethod(generateApiParameters(`${base}/${encodeURIComponent(id)}`))
export const setMcpToolState = (serverId: string, toolId: string, activate: boolean) =>
  post(
    generateApiParameters(
      `${base}/${encodeURIComponent(serverId)}/tools/${encodeURIComponent(toolId)}/state?activate=${activate}`,
    ),
  )
