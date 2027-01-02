// Every system on the site. To add one, import its meta file and list it here.
// Relative paths with extensions let Node's test runner load this file directly.
import cosmosDb from '../app/systems/cosmos-db/meta.js'
import kafka from '../app/systems/kafka/meta.js'
import redis from '../app/systems/redis/meta.js'

export const systems = [cosmosDb, kafka, redis]
