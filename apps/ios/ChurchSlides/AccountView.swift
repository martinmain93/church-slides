import AuthenticationServices
import SwiftUI

/// Signing in, and which library this device shows: its own, or one of the
/// person's organizations (kept in step with everyone else's devices).
struct AccountView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var working = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                let state = store.accountState
                if state.signedIn {
                    Section {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(state.name ?? state.email ?? "Signed in")
                            if let email = state.email, state.name != nil {
                                Text(email).font(.caption).foregroundStyle(.secondary)
                            }
                            if let server = state.otherServer {
                                Text(server).font(.caption).foregroundStyle(.orange)
                            }
                        }
                    }
                    Section {
                        LibraryRow(name: "This device", detail: "Its own songs and services", selected: store.organizationId == nil) {
                            store.open(organization: nil)
                        }
                        ForEach(state.organizations, id: \.id) { org in
                            LibraryRow(name: org.name, detail: Self.roleName(org.role), selected: store.organizationId == org.id) {
                                store.open(organization: org.id)
                            }
                        }
                    } header: {
                        Text("Library")
                    } footer: {
                        if state.organizations.isEmpty {
                            Text("You're not in an organization yet. Ask its owner for an invite.")
                        }
                    }
                    Section {
                        Button("Sign out", role: .destructive) {
                            Task { await store.signOut() }
                        }
                    }
                } else {
                    Section {
                        Button {
                            Task { await signIn() }
                        } label: {
                            HStack {
                                Text("Sign in")
                                if working { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(working)
                    } footer: {
                        Text("Sign in to use your organization's songs and services on this device. Without signing in, it keeps its own.")
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
                Section {
                    Link("Privacy", destination: URL(string: "https://church-slides.netlify.app/privacy.html")!)
                    Link("Terms", destination: URL(string: "https://church-slides.netlify.app/terms.html")!)
                } footer: {
                    Text("Church Slides \(Self.version)")
                }
            }
            .navigationTitle("Account")
            .refreshable { await store.refreshAccount() }
        }
    }

    private func signIn() async {
        working = true
        error = nil
        defer { working = false }
        do {
            let start = try await store.beginSignIn()
            guard let url = URL(string: start.url) else { return }
            let reply = try await webAuthenticationSession.authenticate(using: url, callbackURLScheme: start.callbackScheme)
            try await store.finishSignIn(reply: reply)
        } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            // closed the sheet: nothing to say
        } catch {
            self.error = LibraryStore.text(error)
        }
    }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
    }

    static func roleName(_ role: String) -> String {
        switch role {
        case "owner": "Owner"
        case "admin": "Admin"
        case "operator": "Runs services"
        case "set_leader": "Plans services"
        default: "Member"
        }
    }
}

private struct LibraryRow: View {
    let name: String
    let detail: String
    let selected: Bool
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).foregroundStyle(.primary)
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }
        }
        .buttonStyle(.plain)
        .contentShape(Rectangle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
