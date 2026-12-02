import { z } from 'zod'

export const tcrRegistrySchema = z.enum(['hkccr.ccs.tencentyun.com', 'ccr.ccs.tencentyun.com'])

const ghcrRepository = 'ghcr.io/tungchiahui/tungchiahui_web'

export function tcrRepository(registry: unknown) {
  return `${tcrRegistrySchema.parse(registry)}/tungchiahui/tungchiahui_web`
}

export function configuredTcr(environment: Readonly<Record<string, string>>, repository: string) {
  if (repository !== ghcrRepository || !environment.TUNGCHIAHUI_TCR_REGISTRY) return undefined
  return {
    repository: tcrRepository(environment.TUNGCHIAHUI_TCR_REGISTRY),
    credentials: {
      DEPLOYMENT_REGISTRY_USERNAME: z.string().min(1).parse(environment.TCR_PULL_USERNAME),
      DEPLOYMENT_REGISTRY_TOKEN: z.string().min(1).parse(environment.TCR_PULL_PASSWORD),
    },
  }
}
