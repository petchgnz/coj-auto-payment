import type { CojApi } from '../shared/types'

declare global {
  interface Window {
    api: CojApi
  }
}

export {}
