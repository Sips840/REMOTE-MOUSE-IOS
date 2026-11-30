// swift-tools-version: 5.9

// Swift Playgrounds App project. Playgrounds may rewrite this file when you change
// settings in its App Settings screen; the local network capability below must stay.

import PackageDescription
import AppleProductTypes

let package = Package(
    name: "RemotePad",
    platforms: [
        .iOS("17.0")
    ],
    products: [
        .iOSApplication(
            name: "RemotePad",
            targets: ["AppModule"],
            bundleIdentifier: "com.sips.remotepad",
            teamIdentifier: "",
            displayVersion: "1.1",
            bundleVersion: "2",
            appIcon: .placeholder(icon: .keyboard),
            accentColor: .presetColor(.orange),
            supportedDeviceFamilies: [
                .pad,
                .phone
            ],
            supportedInterfaceOrientations: [
                .portrait,
                .landscapeRight,
                .landscapeLeft,
                .portraitUpsideDown(.when(deviceFamilies: [.pad]))
            ],
            capabilities: [
                .localNetwork(purposeString: "RemotePad finds and controls your laptop on this Wi-Fi network.", bonjourServiceTypes: ["_remotepad._tcp"])
            ]
        )
    ],
    targets: [
        .executableTarget(
            name: "AppModule",
            path: "."
        )
    ]
)
