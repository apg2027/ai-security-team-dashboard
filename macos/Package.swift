// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "MyPersonalAssistant",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "MyPersonalAssistant", targets: ["MyPersonalAssistant"]),
    ],
    targets: [
        .executableTarget(
            name: "MyPersonalAssistant",
            path: "Sources/MyPersonalAssistant",
            exclude: ["logs"]
        ),
    ]
)
