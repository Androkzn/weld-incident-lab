/// <reference types="vite/client" />

// Without these the two variables are `any`, and anything done with them goes unchecked.
interface ImportMetaEnv {
  readonly VITE_API_BASE?: string
  readonly VITE_MOCK?: string
}
