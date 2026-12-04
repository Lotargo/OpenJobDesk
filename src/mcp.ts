import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { actions, labels, type Group } from './input.ts'
import { errorCode, pool } from './db.ts'
import { run } from './core.ts'

export const tools = (Object.keys(actions) as Group[]).map((name) => {
  const properties: Record<string, unknown> = {
    action: { type: 'string', enum: Object.keys(actions[name]) },
  }
  // Keep the top-level schema simple for clients that reject unions of tool arguments.
  const signatures = Object.entries(actions[name]).map(([action, shape]) => {
    const json = z.toJSONSchema(shape, { io: 'input', target: 'draft-7', unrepresentable: 'any' })
    Object.assign(properties, json.properties)
    return action + '(' + (json.required ?? []).join(', ') + ')'
  })
  const description = labels[name] + '. Обязательные поля: ' + signatures.join(', ')
  return {
    name,
    description,
    inputSchema: { type: 'object' as const, properties, required: ['action'], additionalProperties: false },
  }
})
export async function mcp() {
  const server = new Server({ name: 'job-search-local', version: '0.1.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { action, ...input } = params.arguments ?? {}
    try {
      const result = await run(params.name as Group, String(action), input)
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: errorCode(e) }) }] }
    }
  })
  server.onclose = () => {
    void pool.end()
  }
  await server.connect(new StdioServerTransport())
}
