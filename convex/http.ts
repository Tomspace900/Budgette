import { httpRouter } from 'convex/server'
import { auth } from './auth'
import { ask, preflight } from './chat'
import { handleMcp, handleMcpGet, handleMcpOptions } from './mcp'

const http = httpRouter()

auth.addHttpRoutes(http)

http.route({ path: '/api/chat', method: 'POST', handler: ask })
http.route({ path: '/api/chat', method: 'OPTIONS', handler: preflight })

http.route({ path: '/api/mcp', method: 'POST', handler: handleMcp })
http.route({ path: '/api/mcp', method: 'OPTIONS', handler: handleMcpOptions })
http.route({ path: '/api/mcp', method: 'GET', handler: handleMcpGet })

export default http
