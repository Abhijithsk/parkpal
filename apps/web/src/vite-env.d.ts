/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAYA_FAMILY_ID?: string
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}
