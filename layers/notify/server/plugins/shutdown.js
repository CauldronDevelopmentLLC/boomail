// On SIGTERM or SIGINT, end every open event stream at once, so Nitro's
// graceful shutdown does not wait for them (up to 30 s, longer than
// systemd's 20 s stop timeout). Requests in progress still finish.
import { closeStreams } from '../utils/notify-hub.js'

export default defineNitroPlugin(() => {
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, closeStreams)
})
