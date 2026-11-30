# Building RemotePad in Xcode (Mac)

The app code lives in `../RemotePad.swiftpm` and is shared by Swift Playgrounds and Xcode, so a fix in one place
fixes both. This folder adds what a full Xcode app needs: `Info.plist` (all permissions, launch screen),
`Assets.xcassets` (app icon, accent colour, launch screen colour and logo) and `project.yml`.

## Option A: quickest (no setup)

Double click `RemotePad.swiftpm`. Xcode opens it as an app project; pick your iPhone or iPad and press Run.
Same limits as Swift Playgrounds (placeholder icon, voice needs the capabilities added in the project settings).

## Option B: full Xcode project (recommended for icons, launch screen, TestFlight)

1. Install Xcode from the App Store, open it once, sign in with your Apple ID (Xcode > Settings > Accounts).
2. Install XcodeGen: `brew install xcodegen` (Homebrew from https://brew.sh if you don't have it).
3. In Terminal: `cd path/to/ipad/Xcode` then `xcodegen`. It creates `RemotePad.xcodeproj` here.
4. Open `RemotePad.xcodeproj`. Select the RemotePad target > Signing & Capabilities > Team: your Apple ID.
   If the bundle id is taken, change `com.sips.remotepad` to something unique.
5. Plug in the iPhone/iPad, trust the Mac, enable Developer Mode on the device when asked
   (Settings > Privacy & Security > Developer Mode), pick it as the run destination, press Run.

Already set in `Info.plist`: local network + Bonjour (`_remotepad._tcp`), microphone and speech recognition
(voice works without extra steps), saving photos, received files visible in the Files app, all orientations,
and the launch screen.

## Option C: manual, without XcodeGen

File > New > Project > iOS App (SwiftUI, Swift). Delete the template's `ContentView.swift`, its `...App.swift`
file and its Assets catalog. Drag the folders `App`, `Core`, `Net`, `Theme`, `Components`, `Screens` from
`RemotePad.swiftpm` into the project ("Create groups", target ticked) and drag in this folder's `Assets.xcassets`.
Under Build Settings set "Info.plist File" to this `Info.plist` and "Generate Info.plist File" to No.
Minimum deployment iOS 17.0.

## Where your artwork goes

| Asset | File(s) | Size |
|---|---|---|
| App icon | `Assets.xcassets/AppIcon.appiconset` | one 1024 x 1024 PNG, no transparency, square corners (iOS rounds them). Optional dark and tinted versions |
| Launch screen logo | `Assets.xcassets/LaunchLogo.imageset` | PNG at 1x / 2x / 3x (e.g. 200, 400, 600 px wide), transparent background |
| Launch background | `Assets.xcassets/LaunchBackground.colorset` | already set: grey in light mode, charcoal in dark mode |

Drop the files onto the slots in Xcode's asset editor, or send them in the chat and they get wired in
(including the Swift Playgrounds icon).
