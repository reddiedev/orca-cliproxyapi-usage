// The plugin ships no @types/node; this is the slice of node:http the worker tests use.
declare module 'node:http' {
  type Req = { url?: string; method?: string; on(event: 'data' | 'end', cb: (chunk?: string) => void): void }
  type Res = { writeHead(status: number): { end(body: string): void } }
  export type Server = {
    listen(port: number, host: string, cb: () => void): void
    address(): { port: number } | string | null
    close(): void
    closeAllConnections(): void
  }
  export function createServer(handler: (req: Req, res: Res) => void): Server
}
