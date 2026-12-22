import AVFoundation

/// The microphone as the speech server takes it: 16 kHz mono 16-bit, a tenth
/// of a second at a time (as `practice/pcm.ts` does in the browser).
final class PracticeMic: @unchecked Sendable {
    enum Problem: Error { case missing, busy }

    static let rate = 16_000.0
    private static let messageBytes = 3_200
    private let audio = AVAudioEngine()
    private var tapped = false
    /// The audio thread's own: sound not yet a whole message.
    private var held = Data()
    #if DEBUG && targetEnvironment(simulator)
    private var file: Task<Void, Never>?
    #endif

    /// Asks for the microphone the first time.
    static func allowed() async -> Bool {
        #if DEBUG && targetEnvironment(simulator)
        if soundFile != nil { return true }
        #endif
        return await AVAudioApplication.requestRecordPermission()
    }

    func start(_ send: @escaping @Sendable (Data) -> Void) throws {
        #if targetEnvironment(simulator)
        // The simulator's audio engine aborts the app if asked for the
        // microphone. A test build plays a recording instead (`defaults write
        // app.churchslides.mobile practiceSound /path/to.wav`).
        #if DEBUG
        guard let url = Self.soundFile else { throw Problem.missing }
        file = Task.detached { await Self.play(url, send) }
        #else
        throw Problem.missing
        #endif
        #else
        let session = AVAudioSession.sharedInstance()
        // Measurement: no voice processing, which takes an instrument for
        // noise. Mixing: what's playing to practise along with goes on.
        do {
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
            try session.setActive(true)
        } catch { throw Problem.busy }
        guard session.isInputAvailable else { throw Problem.missing }
        let node = audio.inputNode
        let format = node.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0,
              let out = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Self.rate, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: format, to: out) else { throw Problem.missing }
        converter.sampleRateConverterQuality = AVAudioQuality.high.rawValue
        node.installTap(onBus: 0, bufferSize: 4_096, format: format) { [weak self] buffer, _ in
            guard let self, let pcm = Self.convert(buffer, converter, out) else { return }
            self.held.append(pcm)
            while self.held.count >= Self.messageBytes {
                send(Data(self.held.prefix(Self.messageBytes)))
                self.held = Data(self.held.dropFirst(Self.messageBytes))
            }
        }
        tapped = true
        audio.prepare()
        do { try audio.start() } catch {
            stop()
            throw Problem.busy
        }
        #endif
    }

    func stop() {
        #if DEBUG && targetEnvironment(simulator)
        file?.cancel()
        file = nil
        #endif
        audio.stop()
        if tapped {
            audio.inputNode.removeTap(onBus: 0)
            tapped = false
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// One buffer at the server's rate. The converter keeps its place between
    /// calls, so buffers join without a click.
    private static func convert(_ buffer: AVAudioPCMBuffer, _ converter: AVAudioConverter, _ format: AVAudioFormat) -> Data? {
        let frames = AVAudioFrameCount(Double(buffer.frameLength) * rate / buffer.format.sampleRate) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return nil }
        var given = false
        let status = converter.convert(to: out, error: nil) { _, state in
            if given { state.pointee = .noDataNow; return nil }
            given = true
            state.pointee = .haveData
            return buffer
        }
        guard status != .error, out.frameLength > 0, let samples = out.int16ChannelData?[0] else { return nil }
        return Data(bytes: samples, count: Int(out.frameLength) * 2)
    }

    #if DEBUG && targetEnvironment(simulator)
    private static var soundFile: URL? {
        UserDefaults.standard.string(forKey: "practiceSound").map { URL(fileURLWithPath: $0) }
    }

    private static func play(_ url: URL, _ send: @Sendable (Data) -> Void) async {
        guard let file = try? AVAudioFile(forReading: url),
              let out = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: file.processingFormat, to: out) else { return }
        let frames = AVAudioFrameCount(file.processingFormat.sampleRate / 10)
        let clock = ContinuousClock()
        var next = clock.now
        while !Task.isCancelled, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames),
              (try? file.read(into: buffer, frameCount: frames)) != nil, buffer.frameLength > 0 {
            if let pcm = convert(buffer, converter, out) { send(pcm) }
            next = next.advanced(by: .milliseconds(100))
            try? await clock.sleep(until: next)
        }
    }
    #endif
}
