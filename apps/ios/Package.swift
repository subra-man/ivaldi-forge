// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "IvaldiMobile",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(name: "IvaldiCore", targets: ["IvaldiCore"]),
    ],
    targets: [
        .target(
            name: "IvaldiCore",
            path: "Sources/IvaldiCore"
        ),
        .testTarget(
            name: "IvaldiCoreTests",
            dependencies: ["IvaldiCore"],
            path: "Tests/IvaldiCoreTests"
        ),
    ]
)
