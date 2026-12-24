import SwiftUI

/// "Send feedback": the same four kinds, words and inbox as on the computer
/// and in the web app (`src/components/FeedbackForm.tsx`). When it can't be
/// sent (no internet), the same words can go by email instead.
struct FeedbackView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var kind = Kind.problem
    @State private var message = ""
    /// Starts as the signed-in person's email, which they can clear.
    @State var contact: String
    @State private var status = Status.editing
    /// There's no mail app to open: show the address instead.
    @State private var noMailApp = false
    @State private var askingToDiscard = false
    @FocusState private var writing: Bool

    private static let email = "martinmain93@gmail.com"

    enum Kind: String, CaseIterable {
        case problem, idea, praise, other

        var label: String {
            switch self {
            case .problem: "Something's wrong"
            case .idea: "An idea"
            case .praise: "It worked well"
            case .other: "Something else"
            }
        }

        var hint: String {
            switch self {
            case .problem: "What happened, and what did you expect? When during the service was it?"
            case .idea: "What would make Church Slides better for your church?"
            case .praise: "What went well? It helps to know what to keep."
            case .other: "Anything you'd like the developers to know."
            }
        }
    }

    enum Status: Equatable {
        case editing, sending, sent
        case failed(String)
    }

    private var words: String { message.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var who: String { contact.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            if status == .sent {
                ContentUnavailableView {
                    Label("Thank you", systemImage: "checkmark.circle")
                } description: {
                    Text("Your feedback has been sent." + (who.isEmpty ? "" : " If there's a question about it, you'll hear back."))
                }
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
            } else {
                form
            }
        }
        .interactiveDismissDisabled(status == .sending || (status != .sent && !words.isEmpty))
    }

    private var form: some View {
        Form {
            Section {
                Picker("About", selection: $kind) {
                    ForEach(Kind.allCases, id: \.self) { Text($0.label) }
                }
                TextField(kind.hint, text: $message, axis: .vertical)
                    .lineLimit(5...12)
                    .focused($writing)
                    .accessibilityLabel("Your feedback")
                    .onChange(of: message) {
                        let limit = Int(feedbackLimit())
                        if message.unicodeScalars.count > limit {
                            message = String(String.UnicodeScalarView(message.unicodeScalars.prefix(limit)))
                        }
                    }
            } footer: {
                Text("Goes straight to the person who makes Church Slides. Every message is read.")
            }
            Section("Your email or church (optional)") {
                TextField("So you can get a reply", text: $contact)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityLabel("Your email or church")
            }
            if case let .failed(why) = status {
                Section {
                    Text(why).foregroundStyle(.red)
                    if noMailApp {
                        Text("Email \(Self.email)").textSelection(.enabled)
                    } else {
                        Button("Email instead", action: emailInstead).disabled(words.isEmpty)
                    }
                } footer: {
                    Text("You can also send it by email.")
                }
            }
        }
        .disabled(status == .sending)
        .navigationTitle("Send feedback")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") {
                    if words.isEmpty { dismiss() } else { askingToDiscard = true }
                }
                .disabled(status == .sending)
            }
            ToolbarItem(placement: .confirmationAction) {
                if status == .sending {
                    ProgressView()
                } else {
                    Button("Send") { Task { await send() } }.disabled(words.isEmpty)
                }
            }
        }
        .alert("Discard your feedback?", isPresented: $askingToDiscard) {
            Button("Discard", role: .destructive) { dismiss() }
            Button("Keep writing", role: .cancel) {}
        }
        .onAppear { writing = true }
    }

    private func send() async {
        writing = false
        status = .sending
        let device = UIDevice.current
        // A test build never writes to the real inbox (`defaults write
        // app.churchslides.mobile feedbackAddress http://key@localhost:8790/1`).
        #if DEBUG
        let testAddress: String? = UserDefaults.standard.string(forKey: "feedbackAddress") ?? ""
        #else
        let testAddress: String? = nil
        #endif
        do {
            try await sendFeedback(
                form: FeedbackForm(kind: kind.rawValue, message: words, contact: who),
                sender: FeedbackSender(
                    app: "ios",
                    version: AccountView.version,
                    device: device.model,
                    os: device.systemName,
                    osVersion: device.systemVersion
                ),
                testAddress: testAddress
            )
            status = .sent
        } catch {
            status = .failed(LibraryStore.text(error))
        }
    }

    private func emailInstead() {
        let body = "\(kind.label)\n\n\(words)" + (who.isEmpty ? "" : "\n\nFrom: \(who)")
        // Only plain letters and digits go as they are, so an & or a + stays part of the message.
        guard let text = body.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
              let url = URL(string: "mailto:\(Self.email)?body=\(text)") else { return }
        openURL(url) { opened in noMailApp = !opened }
    }
}
