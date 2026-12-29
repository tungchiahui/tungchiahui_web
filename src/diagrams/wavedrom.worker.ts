import JSON5 from 'json5'
import skin from 'wavedrom/skins/default.js'
import renderAny from 'wavedrom-render-any'
import stringify from 'wavedrom-stringify'
import { z } from 'zod'
import { check, guardTree, serve } from './worker'

z.config({ jitless: true })
const label = z.string().max(180)
const lane = z
  .object({
    name: label.optional(),
    wave: z.string().max(256).optional(),
    data: z.union([z.array(label).max(256), z.string().max(2048)]).optional(),
    node: z.string().max(256).optional(),
    period: z.number().min(0.25).max(8).optional(),
    phase: z.number().min(-64).max(64).optional(),
  })
  .strict()
const group: z.ZodType<unknown> = z.lazy(() => z.union([lane, z.tuple([label]).rest(group)]))
const heading = z
  .object({
    text: label.optional(),
    tick: z.number().int().optional(),
    tock: z.number().int().optional(),
  })
  .strict()
const signal = z
  .object({
    signal: z.array(group).min(1).max(96),
    edge: z.array(label).max(128).optional(),
    head: heading.optional(),
    foot: heading.optional(),
    config: z
      .object({ hscale: z.number().int().min(1).max(8).optional() })
      .strict()
      .optional(),
  })
  .strict()
const bits = z.number().int().min(1).max(256)
const register = z
  .object({
    reg: z
      .array(
        z
          .object({
            bits,
            name: z.union([label, z.number()]).optional(),
            attr: z.union([label, z.array(label).max(6)]).optional(),
            type: z.number().int().min(0).max(15).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(128),
    config: z
      .object({
        bits: bits.optional(),
        lanes: z.number().int().min(1).max(16).optional(),
        hspace: z.number().min(100).max(2400).optional(),
        vspace: z.number().min(30).max(400).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
serve(({ source }) => {
  const obj: unknown = JSON5.parse(source)
  let count = 0
  guardTree(obj, (key, item) => {
    if (key === 'wave') check(++count <= 96)
    if (typeof item === 'string') check(!/<[a-z!/?]/i.test(item))
  })
  const parsed = z.union([signal, register]).parse(obj)
  if ('reg' in parsed) check(parsed.reg.reduce((sum, field) => sum + field.bits, 0) <= 256)
  return stringify(renderAny(0, parsed, skin))
})
