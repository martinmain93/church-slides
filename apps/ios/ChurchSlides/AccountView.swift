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
                                Text(server).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    // Organizations that added this person, already in another one.
                    ForEach(state.invitations, id: \.id) { invitation in
                        Section {
                            Text("\(invitation.organizationName) wants to add you to its team (\(Self.roleName(invitation.role))).")
                            Button("Join") { answer(invitation, join: true) }
                            Button("No thanks", role: .cancel) { answer(invitation, join: false) }
                        }
                        .disabled(working)
                    }
                    // Your organizations and your role in each; which library is open is
                    // chosen at the top of Services (one place to do it).
                    Section {
                        ForEach(state.organizations, id: \.id) { org in
                            LabeledContent(org.name, value: Self.roleName(org.role))
                        }
                    } header: {
                        Text("Organizations")
                    } footer: {
                        if state.organizations.isEmpty {
                            Text("You're not in an organization yet. Ask an owner or admin to add your email address to the team.")
                        } else {
                            Text("Choose which library you're looking at from the top of Services.")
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
                // Last, as iOS puts it.
                if store.accountState.signedIn {
                    Section {
                        Button("Sign out", role: .destructive) {
                            Task { await store.signOut() }
                        }
                    }
                }
            }
            .navigationTitle("Account")
            .refreshable {
                if store.waitingToJoin { await store.checkIfAdded { false } } else { await store.refreshAccount() }
            }
        }
    }

    private func answer(_ invitation: Invitation, join: Bool) {
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                try await store.answer(invitation, join: join)
            } catch {
                self.error = LibraryStore.text(error)
            }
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
