// Makes ios/ and android/ from Nitro UI's templates, as `bunx create-nitro-ui`
// does for a new app. Runs once: it leaves a folder that is already there.
// The repository does not keep these folders (see the root .gitignore).
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { initializeAndroid } from 'nitro-ui-cli/init-android'
import { initializeIOS } from 'nitro-ui-cli/init-ios'

const root = resolve(import.meta.dir, '..')
if (existsSync(resolve(root, 'ios'))) console.log('ios/ is there already.')
else {
  await initializeIOS({ root, bundleIdentifier: 'com.example.euinitro', displayName: 'Effect UI Nitro' })
  console.log('Made ios/.')
}
if (existsSync(resolve(root, 'android'))) console.log('android/ is there already.')
else {
  await initializeAndroid({ root, applicationId: 'com.example.euinitro', name: 'EuiNitro' })
  console.log('Made android/.')
}
