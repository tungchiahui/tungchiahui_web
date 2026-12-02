import { z } from 'zod'

export const tcrRegistrySchema = z.enum(['hkccr.ccs.tencentyun.com', 'ccr.ccs.tencentyun.com'])

export const ghcrRepository = 'ghcr.io/tungchiahui/tungchiahui_web'

export function tcrRepository(registry: unknown) {
  return `${tcrRegistrySchema.parse(registry)}/tungchiahui/tungchiahui_web`
}

export function configuredTcr(environment: Readonly<Record<string, string>>, repository: string) {
  const registry = environment.TUNGCHIAHUI_TCR_REGISTRY
  if (repository !== ghcrRepository || registry === '') return undefined
  if (registry === undefined)
    return { repository: tcrRepository('hkccr.ccs.tencentyun.com'), credentials: {} }
  const username = z.string().min(1).parse(environment.TCR_PULL_USERNAME)
  const password = z.string().min(1).parse(environment.TCR_PULL_PASSWORD)
  // The explicit pair also passes validation in the retained pre-anonymous release.
  return {
    repository: tcrRepository(registry),
    credentials:
      username === 'anonymous' && password === 'anonymous'
        ? {}
        : {
            DEPLOYMENT_REGISTRY_USERNAME: username,
            DEPLOYMENT_REGISTRY_TOKEN: password,
          },
  }
}
