// The SMTP side of tools/localmail.
//
// Postfix 3.10 does not run without root, so this runs Postfix's own
// smtp-sink on 127.0.0.1:<smtp port> instead. What was tried (2026-11-15):
//   - master: "the master command is reserved for the superuser".
//   - smtpd -S (stand-alone, one connection on stdin) with a private
//     main.cf: it needs mail_owner and setgid_group with different group
//     IDs, maillog_file_prefixes for logging, and the proxymap, rewrite,
//     cleanup and anvil services that only master starts. Without -u it stops
//     with "service requires privileged operation"; with -u it stops with
//     "initgroups: Operation not permitted".
// smtp-sink speaks real SMTP (EHLO, AUTH PLAIN, MAIL, RCPT, DATA) and runs as
// the user, but it accepts every login and every sender. The sender-login
// check (reject_sender_login_mismatch, SENDER_REFUSED) is tested only on
// staging. Accepted messages are written to <run>/sink/.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

function sinkPaths(s) {
  return { dir: path.join(s.run, 'sink'), pid: path.join(s.run, 'smtp-sink.pid'), log: path.join(s.log, 'smtp-sink.log') }
}

export function postfixRunning({ s, running }) {
  return running(s, 'smtp-sink') ? 'smtp-sink' : ''
}

export async function postfixStart({ s, PORTS, waitPort, running }) {
  const p = sinkPaths(s)
  if (running(s, 'smtp-sink')) {
    console.log('smtp-sink: already running')
    return 'smtp-sink'
  }
  const bin = path.join(s.root, 'usr/sbin/smtp-sink')
  if (!fs.existsSync(bin)) throw new Error(`${bin} is missing`)
  fs.mkdirSync(p.dir, { recursive: true })
  const lib = [path.join(s.root, 'usr/lib/postfix'), path.join(s.root, 'usr/lib/x86_64-linux-gnu')].join(':')
  const out = fs.openSync(p.log, 'a')
  // -d template: dump each message to a file in the working directory.
  // 100: connection backlog.
  const child = spawn(bin, ['-d', '%Y%m%d%H%M%S.', `127.0.0.1:${PORTS.smtp}`, '100'], {
    cwd: p.dir,
    env: { ...process.env, LD_LIBRARY_PATH: lib },
    detached: true,
    stdio: ['ignore', out, out]
  })
  fs.writeFileSync(p.pid, String(child.pid))
  child.unref()
  await waitPort(PORTS.smtp)
  console.log(`smtp-sink: 127.0.0.1:${PORTS.smtp} (accepts every sender; Postfix needs root, see tools/localmail/postfix.js)`)
  return 'smtp-sink'
}

export async function postfixStop({ s, stopPid }) {
  console.log(stopPid(s, 'smtp-sink') ? 'smtp-sink: stopped' : 'smtp-sink: not running')
}
