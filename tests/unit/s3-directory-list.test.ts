import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { S3ObjectStorageAdapter } from '../../src/storage/s3-adapter'

const pages: Readonly<Record<string, string>> = {
  'assets:': `
    <IsTruncated>true</IsTruncated>
    <NextContinuationToken>second</NextContinuationToken>
    <CommonPrefixes><Prefix>assets/nested</Prefix></CommonPrefixes>
    <Contents><Key>assets-top.txt</Key></Contents>`,
  'assets:second': `
    <IsTruncated>false</IsTruncated>
    <CommonPrefixes><Prefix>assets/nested/</Prefix></CommonPrefixes>
    <Contents><Key>assets-extra.txt</Key></Contents>`,
  'assets/nested/:': `
    <IsTruncated>false</IsTruncated>
    <CommonPrefixes><Prefix>assets/nested/deeper/</Prefix></CommonPrefixes>
    <Contents><Key>assets/nested/</Key><Size>0</Size></Contents>
    <Contents><Key>assets/nested/file.txt</Key></Contents>`,
  'assets/nested/deeper/:': `
    <IsTruncated>false</IsTruncated>
    <Contents><Key>assets/nested/deeper/</Key><Size>0</Size><ETag></ETag></Contents>
    <Contents><Key>assets/nested/deeper/file.txt</Key></Contents>`,
  'bad/:': '<IsTruncated>true</IsTruncated>',
}

it('pages through directory listings, including AList prefixes without a delimiter', async () => {
  const calls: string[] = []
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method === 'HEAD') {
      if (url.pathname === '/list-test-bucket/assets/nested/') {
        response.writeHead(200).end()
        return
      }
      response.writeHead(404).end()
      return
    }
    const key = `${url.searchParams.get('prefix')}:${url.searchParams.get('continuation-token') ?? ''}`
    const body = pages[key]
    if (url.searchParams.get('delimiter') !== '/' || body === undefined) {
      response.writeHead(400).end()
      return
    }
    calls.push(key)
    response.setHeader('Content-Type', 'application/xml')
    response.end(`<ListBucketResult>${body}</ListBucketResult>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture port')
  const storage = new S3ObjectStorageAdapter({
    accessKeyId: 'list-test-user',
    bucket: 'list-test-bucket',
    endpoint: new URL(`http://127.0.0.1:${address.port}`),
    forcePathStyle: true,
    region: 'us-east-1',
    secretAccessKey: 'list-test-secret',
  })
  try {
    await expect(storage.listObjects('assets')).resolves.toEqual([
      'assets-extra.txt',
      'assets-top.txt',
      'assets/nested/',
      'assets/nested/deeper/file.txt',
      'assets/nested/file.txt',
    ])
    expect(calls).toEqual(['assets:', 'assets:second', 'assets/nested/:', 'assets/nested/deeper/:'])
    calls.length = 0
    await expect(
      storage.listObjects('assets', { excludePrefixes: ['assets/nested/deeper/'] }),
    ).resolves.toEqual([
      'assets-extra.txt',
      'assets-top.txt',
      'assets/nested/',
      'assets/nested/file.txt',
    ])
    expect(calls).toEqual(['assets:', 'assets:second', 'assets/nested/:'])
    await expect(storage.listObjects('bad/')).rejects.toThrow('did not advance')
  } finally {
    storage.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
