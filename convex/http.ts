import { httpRouter } from 'convex/server'
import { auth } from './auth'
import { ask, preflight } from './chat'

const http = httpRouter()

auth.addHttpRoutes(http)

http.route({ path: '/api/chat', method: 'POST', handler: ask })
http.route({ path: '/api/chat', method: 'OPTIONS', handler: preflight })

export default http
