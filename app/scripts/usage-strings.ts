// Adds the privacy strings nitro-system needs to the native projects that
// `bun run native` made from Nitro UI's templates (ios/NitroUI/Info.plist
// and android/app/src/main/AndroidManifest.xml). The templates have no
// place for app keys, and ios/ and android/ are not kept in the repository,
// so this runs after them each time. It adds only what is missing.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** iOS shows these words when it asks the person. Without them the app is killed on first use. */
export const usageStrings: ReadonlyArray<readonly [key: string, text: string]> = [
  ['NSMicrophoneUsageDescription', 'The System and Chat screens listen to you to turn speech into text.'],
  ['NSSpeechRecognitionUsageDescription', 'The System and Chat screens turn what you say into text.'],
  ['NSCameraUsageDescription', 'The System screen shows the camera, and Native chat takes a photo to send.'],
  ['NSPhotoLibraryUsageDescription', 'The System screen can pick an image to read, and Native chat sends photos you pick.'],
]

export const androidPermissions: ReadonlyArray<string> = ['android.permission.RECORD_AUDIO', 'android.permission.CAMERA']

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The plist with each missing key added before its last `</dict>`. */
export const addUsageStrings = (plist: string): string => {
  const missing = usageStrings.filter(([key]) => !plist.includes(`<key>${key}</key>`))
  if (missing.length === 0) return plist
  const end = plist.lastIndexOf('</dict>')
  if (end < 0) throw new Error('Info.plist has no top-level <dict>.')
  const lines = missing.map(([key, text]) => `\t<key>${key}</key>\n\t<string>${escape(text)}</string>\n`).join('')
  return plist.slice(0, end) + lines + plist.slice(end)
}

/** The manifest with each missing permission added after the last `<uses-permission>`, or before `<application`. */
export const addPermissions = (manifest: string): string => {
  const missing = androidPermissions.filter(name => !manifest.includes(`"${name}"`))
  if (missing.length === 0) return manifest
  const at = manifest.indexOf('<application')
  if (at < 0) throw new Error('AndroidManifest.xml has no <application>.')
  const lines = missing.map(name => `<uses-permission android:name="${name}" />\n  `).join('')
  return manifest.slice(0, at) + lines + manifest.slice(at)
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..')
  const plistPath = resolve(root, 'ios/NitroUI/Info.plist')
  if (existsSync(plistPath)) {
    writeFileSync(plistPath, addUsageStrings(readFileSync(plistPath, 'utf8')))
    console.log('Info.plist has the usage strings.')
  }
  const manifestPath = resolve(root, 'android/app/src/main/AndroidManifest.xml')
  if (existsSync(manifestPath)) {
    writeFileSync(manifestPath, addPermissions(readFileSync(manifestPath, 'utf8')))
    console.log('AndroidManifest.xml has the permissions.')
  }
}
