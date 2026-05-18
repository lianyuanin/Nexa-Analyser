import chalk from 'chalk'
import { writeFile } from 'fs/promises'

const debug = process.argv.includes('--debug')
const ts = () => new Date().toLocaleTimeString('en-US', { hour12: false })

const log = {
  info:    (msg) => console.log(chalk.blue(ts()),    chalk.white(msg)),
  success: (msg) => console.log(chalk.green(ts()),   chalk.white(msg)),
  error:   (msg) => console.log(chalk.red(ts()),     chalk.white(msg)),
  warning: (msg) => console.log(chalk.yellow(ts()),  chalk.white(msg)),
  debug:   (msg) => { if (debug) console.log(chalk.gray(ts()), chalk.gray(msg)) },
}

const BASE_URL   = process.env.API_BASE_URL   || 'http://185.190.142.81/api/user/history'
const SESSION_TOKEN = process.env.SESSION_TOKEN
const REFERRER   = 'http://185.190.142.81/app/getnum'
const BATCH_SIZE = 10   // concurrent requests per wave
const PROBE_LIMIT = 500 // try large page first; fall back to actual if API caps it

if (!SESSION_TOKEN) {
  log.error('SESSION_TOKEN not set in .env')
  process.exit(1)
}

const headers = {
  'accept':          '*/*',
  'accept-language': 'en-US,en;q=0.9,bn;q=0.8',
  'cache-control':   'no-cache',
  'content-type':    'application/json',
  'pragma':          'no-cache',
  'sec-gpc':         '1',
  'referer':         REFERRER,
  'x-session-token': SESSION_TOKEN,
}

async function fetchPage(page, limit, status) {
  const url = `${BASE_URL}?page=${page}&status=${status}&limit=${limit}&date_filter=today`
  log.debug(`GET ${url}`)
  const res = await fetch(url, { headers, method: 'GET' })
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching page ${page} status=${status}`)
  return res.json()
}

async function fetchAllPages(label, status) {
  log.info(`${label} probing limit`)

  const probe = await fetchPage(1, PROBE_LIMIT, status)
  const actualLimit = probe.data.length > 50 ? PROBE_LIMIT : probe.data.length || 50
  const totalFromApi = probe.total
  const totalPages   = Math.ceil(totalFromApi / actualLimit)

  log.success(`${label} limit=${actualLimit}  total=${totalFromApi}  pages=${totalPages}`)

  const all = [...probe.data]
  let fetched = 1

  for (let batch = 0; batch < Math.ceil((totalPages - 1) / BATCH_SIZE); batch++) {
    const start = batch * BATCH_SIZE + 2
    const end   = Math.min(start + BATCH_SIZE - 1, totalPages)
    const pages = Array.from({ length: end - start + 1 }, (_, i) => start + i)

    log.info(`${label} fetching pages ${start}-${end} of ${totalPages}`)

    const results = await Promise.allSettled(
      pages.map(p => fetchPage(p, actualLimit, status))
    )

    for (const result of results) {
      if (result.status === 'fulfilled') {
        all.push(...result.value.data)
        fetched++
      } else {
        log.warning(`${label} page failed: ${result.reason?.message}`)
      }
    }

    log.success(`${label} ${all.length} records so far`)
  }

  log.success(`${label} done — ${all.length} of ${totalFromApi} records fetched`)
  return all
}

function tally(map, key, count, earn) {
  const e = map.get(key) ?? { count: 0, earn: 0 }
  e.count += count
  e.earn  += earn ?? 0
  map.set(key, e)
}

function analyze(records) {
  const byNumber   = new Map()
  const byCountry  = new Map()
  const byService  = new Map()
  const byOperator = new Map()
  const byStatus   = new Map()
  const byHour     = new Map()

  for (const r of records) {
    const otps = r.otp_count || 0
    const earn = r.earn_amount || 0

    const num = byNumber.get(r.number) ?? { count: 0, earn: 0, country: r.country, operator: r.operator }
    num.count += otps
    num.earn  += earn
    byNumber.set(r.number, num)

    const ctry = byCountry.get(r.country) ?? { count: 0, earn: 0, numbers: new Set() }
    ctry.count += otps
    ctry.earn  += earn
    ctry.numbers.add(r.number)
    byCountry.set(r.country, ctry)

    tally(byService,  r.service  || 'unknown', otps, earn)
    tally(byOperator, r.operator || 'unknown', otps, earn)
    tally(byStatus,   r.status   || 'unknown', 1, earn)

    const hour = new Date(r.allocated_at.replace(' ', 'T') + 'Z').getUTCHours()
    byHour.set(hour, (byHour.get(hour) ?? 0) + 1)
  }

  return { byNumber, byCountry, byService, byOperator, byStatus, byHour }
}

function bar(value, max, width = 30) {
  const filled = Math.round((value / max) * width)
  return chalk.cyan('█'.repeat(filled)) + chalk.gray('░'.repeat(width - filled))
}

function col(str, width) {
  return String(str ?? '').padEnd(width)
}

function printReport(label, records, stats) {
  const { byNumber, byCountry, byService, byOperator, byStatus, byHour } = stats

  const totalOtps = records.reduce((s, r) => s + (r.otp_count || 0), 0)
  const totalEarn = records.reduce((s, r) => s + (r.earn_amount || 0), 0)

  const sortedNumbers   = [...byNumber.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedCountries = [...byCountry.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedServices  = [...byService.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedOperators = [...byOperator.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedStatuses  = [...byStatus.entries()].sort((a, b) => b[1].count - a[1].count)

  const maxNum  = sortedNumbers[0]?.[1].count   ?? 1
  const maxCtry = sortedCountries[0]?.[1].count ?? 1
  const maxHour = Math.max(...byHour.values(), 1)
  const dim     = chalk.gray

  console.log()
  console.log(chalk.bold.white(`REPORT: ${label}`))

  console.log()
  console.log(chalk.bold.white('SUMMARY'))
  console.log(dim(`  Records    ${records.length}`))
  console.log(dim(`  Total OTPs ${totalOtps}`))
  console.log(dim(`  Earned     $${totalEarn.toFixed(2)}`))
  console.log(dim(`  Numbers    ${byNumber.size} unique`))
  console.log(dim(`  Countries  ${byCountry.size} unique`))

  console.log()
  console.log(chalk.bold.white('STATUS BREAKDOWN'))
  for (const [status, d] of sortedStatuses) {
    console.log(`  ${col(status, 12)} ${d.count} records`)
  }

  console.log()
  console.log(chalk.bold.white('TOP 15 NUMBERS BY OTP COUNT'))
  console.log(dim(`  ${col('Number', 16)} ${col('OTPs', 5)} ${col('Earned', 9)} Country / Operator`))
  for (const [num, d] of sortedNumbers.slice(0, 15)) {
    console.log(`  ${col(num, 16)} ${col(d.count, 5)} ${col('$' + d.earn.toFixed(2), 9)} ${d.country} / ${d.operator}`)
    console.log(`  ${bar(d.count, maxNum)} ${d.count}`)
  }

  console.log()
  console.log(chalk.bold.white('COUNTRIES'))
  console.log(dim(`  ${col('Country', 30)} ${col('OTPs', 5)} ${col('Earned', 9)} Unique Numbers`))
  for (const [country, d] of sortedCountries) {
    console.log(`  ${col(country, 30)} ${col(d.count, 5)} ${col('$' + d.earn.toFixed(2), 9)} ${d.numbers.size}`)
    if (totalOtps > 0) console.log(`  ${bar(d.count, maxCtry)} ${((d.count / totalOtps) * 100).toFixed(1)}%`)
  }

  console.log()
  console.log(chalk.bold.white('SERVICES'))
  console.log(dim(`  ${col('Service', 20)} ${col('OTPs', 5)} Earned`))
  for (const [svc, d] of sortedServices) {
    console.log(`  ${col(svc, 20)} ${col(d.count, 5)} $${d.earn.toFixed(2)}`)
  }

  console.log()
  console.log(chalk.bold.white('OPERATORS'))
  console.log(dim(`  ${col('Operator', 24)} ${col('OTPs', 5)} Earned`))
  for (const [op, d] of sortedOperators) {
    console.log(`  ${col(op, 24)} ${col(d.count, 5)} $${d.earn.toFixed(2)}`)
  }

  console.log()
  console.log(chalk.bold.white('HOURLY ACTIVITY (UTC)'))
  for (let h = 0; h < 24; h++) {
    const count = byHour.get(h) ?? 0
    if (count === 0) continue
    const label2 = String(h).padStart(2, '0') + ':00'
    console.log(`  ${dim(label2)}  ${bar(count, maxHour)} ${count}`)
  }

  const [topNum, topNumData]      = sortedNumbers[0]   ?? []
  const [topCountry, topCtryData] = sortedCountries[0] ?? []
  const [topService]              = sortedServices[0]  ?? []

  console.log()
  console.log(chalk.bold.white('WINNERS'))
  if (topNum)     console.log(`  ${chalk.green('Best number')}   ${topNum}  ${topNumData.count} OTPs  ${topNumData.country} via ${topNumData.operator}`)
  if (topCountry) console.log(`  ${chalk.green('Best country')}  ${topCountry}  ${topCtryData.count} OTPs  ${topCtryData.numbers.size} unique numbers`)
  if (topService) console.log(`  ${chalk.green('Top service')}   ${topService}`)
  console.log()
}

async function main() {
  log.info('Session token loaded')

  const date = new Date().toISOString().slice(0, 10)

  const [successRecords, allRecords] = await Promise.all([
    fetchAllPages('SUCCESS', 'success'),
    fetchAllPages('ALL',     ''),
  ])

  const successFile = `otp_success_${date}.json`
  const allFile     = `otp_all_${date}.json`

  await Promise.all([
    writeFile(successFile, JSON.stringify({ fetched_at: new Date().toISOString(), total: successRecords.length, data: successRecords }, null, 2)),
    writeFile(allFile,     JSON.stringify({ fetched_at: new Date().toISOString(), total: allRecords.length,     data: allRecords     }, null, 2)),
  ])

  log.success(`Saved ${successFile}`)
  log.success(`Saved ${allFile}`)

  printReport('Successful OTPs', successRecords, analyze(successRecords))
  printReport('All Records',     allRecords,     analyze(allRecords))
}

main().catch(err => {
  log.error(err.message)
  log.debug(err.stack)
  process.exit(1)
})
