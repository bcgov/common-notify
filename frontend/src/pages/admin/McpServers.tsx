import { useEffect, useState } from 'react'
import { Button, TextField } from '@bcgov/design-system-react-components'
import PageHeading from '@/components/PageHeading'
import NotAuthorized from '@/components/NotAuthorized'
import UserService from '@/service/user-service'
import { SsoRole } from '@/enum/sso-role.enum'
import {
  listMcpServers,
  saveMcpServer,
  removeMcpServer,
  setMcpToolState,
} from '@/api/mcpConsole.api'
import type { McpServer, SaveMcpServer } from '@/api/mcpConsole.api'
import { showSuccessToast } from '@/redux/utils/toastUtils'
import '@/scss/pages/mcp-servers.scss'

function message(error: unknown): string {
  const body = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message
  if (Array.isArray(body)) return body.join('; ')
  return body || (error instanceof Error ? error.message : 'Request failed')
}

export default function McpServers() {
  const isAdmin = UserService.hasRole(SsoRole.NOTIFY_ADMIN)
  const [servers, setServers] = useState<McpServer[]>([])
  const [editing, setEditing] = useState<SaveMcpServer | null>(null)
  const [originalUrl, setOriginalUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!isAdmin) return
    let active = true
    listMcpServers()
      .then((rows) => {
        if (active) setServers(rows)
      })
      .catch((reason) => {
        if (active) setError(message(reason))
      })
    return () => {
      active = false
    }
  }, [isAdmin])
  if (!isAdmin) return <NotAuthorized />

  async function change(operation: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    try {
      await operation()
      setEditing(null)
      setServers(await listMcpServers())
      showSuccessToast(success)
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page mcp-servers">
      <PageHeading title="MCP Servers" />
      <p>Manage the servers Notify uses to look up recipients. Changes apply to all tenants.</p>
      {error && (
        <div role="alert" className="mcp-servers__error">
          {error}
        </div>
      )}
      <Button
        variant="primary"
        isDisabled={busy}
        onPress={() => {
          setEditing({ name: '', url: '', key: '' })
          setOriginalUrl('')
          setError('')
        }}
      >
        Add MCP server
      </Button>
      <table className="mcp-servers__table">
        <caption>Registered MCP servers</caption>
        <thead>
          <tr>
            <th scope="col">Server</th>
            <th scope="col">Destination</th>
            <th scope="col">Tools</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {servers.map((server) => (
            <tr key={server.id}>
              <th scope="row">{server.name}</th>
              <td>{server.url}</td>
              <td>
                {server.tools.length
                  ? server.tools.map((tool) => (
                      <div key={tool.id}>
                        <strong>{tool.name}</strong>
                        <p>{tool.description}</p>
                        <label>
                          <input
                            type="checkbox"
                            checked={tool.enabled}
                            disabled={busy}
                            onChange={(event) => {
                              void change(
                                () => setMcpToolState(server.id, tool.id, event.target.checked),
                                'Tool updated',
                              )
                            }}
                          />{' '}
                          Enable {tool.name}
                        </label>
                      </div>
                    ))
                  : 'No discovered tools'}
              </td>
              <td>
                <Button
                  isDisabled={busy}
                  aria-label={`Edit ${server.name}`}
                  onPress={() => {
                    setEditing({ id: server.id, name: server.name, url: server.url, key: '' })
                    setOriginalUrl(server.url)
                    setError('')
                  }}
                >
                  Edit
                </Button>
                <Button
                  isDisabled={busy}
                  aria-label={`Remove ${server.name}`}
                  onPress={() => {
                    void change(() => removeMcpServer(server.id), 'MCP server removed')
                  }}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <form
          className="mcp-servers__form"
          onSubmit={(event) => {
            event.preventDefault()
            if (editing.id && editing.url !== originalUrl && !editing.key?.trim()) {
              setError('Changing the server URL requires a new key')
              return
            }
            void change(
              () => saveMcpServer({ ...editing, key: editing.key || undefined }),
              'MCP server saved',
            )
          }}
        >
          <h2>{editing.id ? `Edit ${editing.name}` : 'Add MCP server'}</h2>
          <TextField
            label="Server name"
            value={editing.name}
            isRequired
            isDisabled={busy}
            onChange={(name) => setEditing({ ...editing, name })}
          />
          <TextField
            label="Server URL"
            value={editing.url}
            isRequired
            isDisabled={busy}
            onChange={(url) => setEditing({ ...editing, url })}
          />
          <TextField
            label="Server key"
            type="password"
            value={editing.key ?? ''}
            isRequired={Boolean(editing.id && editing.url !== originalUrl)}
            isDisabled={busy}
            onChange={(key) => setEditing({ ...editing, key })}
          />
          <p>Keys are write-only. Enter a new key whenever the server URL changes.</p>
          <div className="mcp-servers__actions">
            <Button variant="primary" type="submit" isDisabled={busy}>
              Save server
            </Button>
            <Button isDisabled={busy} onPress={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
