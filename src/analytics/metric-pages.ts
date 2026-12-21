import { z } from 'zod'
import { type PublicMetricRow, publicMetricRowSchema } from './public-overview'

const pageSize = 5000
const pageSchema = z.array(publicMetricRowSchema).max(pageSize)

export async function readMetricPages(
  fetchPage: (offset: number, limit: number) => Promise<unknown>,
) {
  const rows = new Map<string, PublicMetricRow>()
  for (let offset = 0; offset <= 50_000; offset += pageSize) {
    const page = pageSchema.parse(await fetchPage(offset, pageSize))
    if (page.length === 0) break
    const before = rows.size
    for (const row of page) rows.set(row.name, row)
    if (rows.size === before || rows.size > 50_000) throw new Error('Invalid analytics pagination')
    if (page.length < pageSize) break
  }
  return [...rows.values()]
}
