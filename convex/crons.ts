import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()

// Une lecture par jour, à 7 h 23 à Paris l'été : les banques limitent les lectures faites sans
// l'utilisateur à 4 par jour et par compte, et chaque passage en coûte deux (opérations et
// solde). Le reste sert au bouton « Synchroniser ».
crons.cron('synchronisation bancaire', '23 5 * * *', internal.banks.syncAll, {})

export default crons
