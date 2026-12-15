import SwiftUI

struct Forecast: Decodable {
    struct Station: Decodable, Identifiable {
        let id, name: String
        let mean, low, high: [Double]
    }
    let fetched: String
    let dates: [String]
    let stations: [Station]

    static func decode(_ bytes: Data) throws -> Forecast {
        let f = try JSONDecoder().decode(Self.self, from: bytes)
        guard f.dates.count == 7, !f.stations.isEmpty,
              f.stations.allSatisfy({ $0.mean.count == 7 && $0.low.count == 7 && $0.high.count == 7 })
        else { throw URLError(.cannotParseResponse) }
        return f
    }

    static var today: String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.timeZone = TimeZone(identifier: "Asia/Taipei")
        fmt.dateFormat = "yyyy-MM-dd"
        return fmt.string(from: Date())
    }
}

struct ForecastView: View {
    @AppStorage("station") private var station = "keelung"
    @Environment(\.scenePhase) private var phase
    @State private var forecast: Forecast?
    @State private var failed = false
    private let cache = URL.cachesDirectory.appendingPathComponent("seven-days.json")

    var body: some View {
        NavigationStack {
            List {
                if failed {
                    Button("連線失敗，點此重試") { Task { await load() } }
                }
                if let f = forecast {
                    details(f)
                } else if !failed {
                    ProgressView("取得海溫預報…")
                }
                Link("查看全部測點與資料來源 ↗", destination: URL(string: "#forecast", relativeTo: site)!)
            }
            .navigationTitle("七日海溫預報")
            .refreshable { await load() }
            .task(id: phase) {
                guard phase == .active else { return }
                if forecast == nil, let bytes = try? Data(contentsOf: cache) {
                    forecast = try? Forecast.decode(bytes)
                }
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(nanoseconds: 900_000_000_000)
                }
            }
        }
    }

    @ViewBuilder private func details(_ f: Forecast) -> some View {
        let current = f.stations.first { $0.id == station } ?? f.stations[0]
        let days = f.dates.indices.filter { f.dates[$0] >= Forecast.today }
        Section {
            Picker("測點", selection: $station) {
                ForEach(f.stations) { s in Text(s.name).tag(s.id) }
            }
            if days.isEmpty {
                Text("預報已到期，請連線更新。")
            } else {
                ForEach(days, id: \.self) { i in
                    HStack {
                        Text(String(f.dates[i].suffix(5)).replacingOccurrences(of: "-", with: "/"))
                        Spacer()
                        VStack(alignment: .trailing) {
                            Text("平均 \(current.mean[i], specifier: "%.1f") °C").font(.headline)
                            Text("\(current.low[i], specifier: "%.1f") – \(current.high[i], specifier: "%.1f") °C")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }.monospacedDigit()
                }
            }
        } header: {
            Text("農業部水產試驗所 AI應用小組")
        } footer: {
            Text("臺灣時間 · 日平均與最低至最高海溫\n\(failed ? "離線快取" : "資料取得") \(f.fetched.prefix(16))\nOpen-Meteo · Météo-France SST · E.U. Copernicus Marine Service Information\n模式預報，近岸可能有差異。")
        }
    }

    @MainActor private func load() async {
        do {
            let url = site.appendingPathComponent("data/forecast.json")
            let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
            let (bytes, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let next = try Forecast.decode(bytes)
            try Task.checkCancellation()
            forecast = next
            failed = false
            try? bytes.write(to: cache, options: .atomic)
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}
