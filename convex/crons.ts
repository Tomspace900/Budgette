import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()

// Chaque matin (6 h 30 à Paris l'hiver, 7 h 30 l'été), les comptes basculés sur la banque sont relus.
crons.daily('lecture quotidienne des banques', { hourUTC: 5, minuteUTC: 30 }, internal.banks.syncDaily, {})

export default crons
