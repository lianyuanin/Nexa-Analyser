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

const BASE_URL = process.env.API_BASE_URL || 'http://185.190.142.81/api/user/history'
const SESSION_TOKEN = process.env.SESSION_TOKEN
const LIMIT = 50

if (!SESSION_TOKEN) {
  log.error('SESSION_TOKEN not set in .env')
  process.exit(1)
}

const headers = {
  'accept': '*/*',
  'accept-language': 'en-US,en;q=0.9',
  'cache-control': 'no-cache',
  'content-type': 'application/json',
  'pragma': 'no-cache',
  'x-session-token': SESSION_TOKEN,
}

async function fetchPage(page) {
  const url = `${BASE_URL}?page=${page}&status=success&limit=${LIMIT}&date_filter=today`
  log.debug(`GET ${url}`)
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`HTTP ${res.status} on page ${page}`)
  return res.json()
}

function tally(map, key, otpCount, earn) {
  const entry = map.get(key) ?? { count: 0, earn: 0 }
  entry.count += otpCount
  entry.earn  += earn
  map.set(key, entry)
}

function analyze(records) {
  const byNumber   = new Map()
  const byCountry  = new Map()
  const byService  = new Map()
  const byOperator = new Map()
  const byHour     = new Map()

  for (const r of records) {
    const num = byNumber.get(r.number) ?? { count: 0, earn: 0, country: r.country, operator: r.operator }
    num.count += r.otp_count
    num.earn  += r.earn_amount
    byNumber.set(r.number, num)

    const ctry = byCountry.get(r.country) ?? { count: 0, earn: 0, numbers: new Set() }
    ctry.count += r.otp_count
    ctry.earn  += r.earn_amount
    ctry.numbers.add(r.number)
    byCountry.set(r.country, ctry)

    tally(byService,  r.service,  r.otp_count, r.earn_amount)
    tally(byOperator, r.operator, r.otp_count, r.earn_amount)

    const hour = new Date(r.allocated_at.replace(' ', 'T') + 'Z').getUTCHours()
    byHour.set(hour, (byHour.get(hour) ?? 0) + 1)
  }

  return { byNumber, byCountry, byService, byOperator, byHour }
}

function bar(value, max, width = 28) {
  const filled = Math.round((value / max) * width)
  return chalk.cyan('█'.repeat(filled)) + chalk.gray('░'.repeat(width - filled))
}

function col(str, width) {
  return String(str).padEnd(width)
}

function printReport(records, stats) {
  const { byNumber, byCountry, byService, byOperator, byHour } = stats

  const totalOtps  = records.reduce((s, r) => s + r.otp_count, 0)
  const totalEarn  = records.reduce((s, r) => s + r.earn_amount, 0)

  const sortedNumbers   = [...byNumber.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedCountries = [...byCountry.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedServices  = [...byService.entries()].sort((a, b) => b[1].count - a[1].count)
  const sortedOperators = [...byOperator.entries()].sort((a, b) => b[1].count - a[1].count)

  const maxNum  = sortedNumbers[0]?.[1].count  ?? 1
  const maxCtry = sortedCountries[0]?.[1].count ?? 1
  const maxHour = Math.max(...byHour.values(), 1)

  const dim = chalk.gray

  console.log()
  console.log(chalk.bold.white('SUMMARY'))
  console.log(dim(`  Records   ${records.length}`))
  console.log(dim(`  OTPs      ${totalOtps}`))
  console.log(dim(`  Earned    $${totalEarn.toFixed(2)}`))
  console.log(dim(`  Numbers   ${byNumber.size} unique`))
  console.log(dim(`  Countries ${byCountry.size} unique`))

  console.log()
  console.log(chalk.bold.white('TOP NUMBERS'))
  console.log(dim(`  ${col('Number', 16)} ${col('OTPs', 5)} ${col('Earned', 8)} Country`))
  for (const [num, d] of sortedNumbers.slice(0, 10)) {
    console.log(`  ${col(num, 16)} ${col(d.count, 5)} ${col('$' + d.earn.toFixed(2), 8)} ${d.country}`)
    console.log(`  ${bar(d.count, maxNum)} ${d.count} OTP${d.count > 1 ? 's' : ''}`)
  }

  console.log()
  console.log(chalk.bold.white('COUNTRIES'))
  console.log(dim(`  ${col('Country', 28)} ${col('OTPs', 5)} ${col('Earned', 8)} Numbers`))
  for (const [country, d] of sortedCountries) {
    console.log(`  ${col(country, 28)} ${col(d.count, 5)} ${col('$' + d.earn.toFixed(2), 8)} ${d.numbers.size}`)
    console.log(`  ${bar(d.count, maxCtry)} ${((d.count / totalOtps) * 100).toFixed(1)}%`)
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
    const label = String(h).padStart(2, '0') + ':00'
    console.log(`  ${dim(label)}  ${bar(count, maxHour)} ${count}`)
  }

  const [topNum, topNumData]     = sortedNumbers[0] ?? []
  const [topCountry, topCtryData] = sortedCountries[0] ?? []
  const [topService]              = sortedServices[0] ?? []

  console.log()
  console.log(chalk.bold.white('WINNERS'))
  console.log(`  ${chalk.green('Best number')}   ${topNum}  ${topNumData?.count} OTPs  ${topNumData?.country} via ${topNumData?.operator}`)
  console.log(`  ${chalk.green('Best country')}  ${topCountry}  ${topCtryData?.count} OTPs  ${topCtryData?.numbers.size} unique numbers`)
  console.log(`  ${chalk.green('Top service')}   ${topService}`)
  console.log()
}

async function main() {
  log.info('Session token loaded')
  log.info('Fetching page 1')

  const first = await fetchPage(1)
  const allRecords = [...first.data]
  const totalPages = first.total_pages

  log.success(`Page 1 of ${totalPages} fetched — ${first.data.length} records`)

  for (let p = 2; p <= totalPages; p++) {
    log.info(`Fetching page ${p} of ${totalPages}`)
    const page = await fetchPage(p)
    allRecords.push(...page.data)
    log.success(`Page ${p} fetched — ${page.data.length} records`)
  }

  log.success(`All pages fetched — ${allRecords.length} total records`)

  const date = new Date().toISOString().slice(0, 10)
  const jsonFile = `otp_history_${date}.json`
  await writeFile(jsonFile, JSON.stringify({ fetched_at: new Date().toISOString(), total: allRecords.length, data: allRecords }, null, 2))
  log.success(`Raw data saved to ${jsonFile}`)

  const stats = analyze(allRecords)
  printReport(allRecords, stats)
}

main().catch(err => {
  log.error(err.message)
  process.exit(1)
})
