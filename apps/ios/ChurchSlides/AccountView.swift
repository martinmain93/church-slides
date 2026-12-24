import AuthenticationServices
import SwiftUI

/// Signing in, and which library this device shows: its own, or one of the
/// person's organizations (kept in step with everyone else's devices).
struct AccountView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var working = false
    @State private var error: String?
    /// What an invite did, said once.
    @State private var joined: String?
    @State private var joining = false
    @State private var askingForInvite = false
    @State private var invite = ""
    @State private var showFeedback = false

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
                        joinWithInvite
                    } header: {
                        Text("Organizations")
                    } footer: {
                        if state.organizations.isEmpty {
                            Text("You're not in an organization yet. Ask an owner or admin to add your email address to the team, or to send you an invite.")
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
                                if working, !joining { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(working)
                        joinWithInvite
                    } footer: {
                        Text("Sign in to use your organization's songs and services on this device. Without signing in, it keeps its own.")
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
                if let joined {
                    Section { Text(joined) }
                }
                Section {
                    Button("Send feedback") { showFeedback = true }
                    Link("Privacy", destination: URL(string: "https://churchslides.app/privacy")!)
                    Link("Terms", destination: URL(string: "https://churchslides.app/terms")!)
                } footer: {
                    Text("Church Slides \(Self.version)")
                }
                // Last, as iOS puts it.
                if store.accountState.signedIn {
                    Section {
                        Button("Sign out", role: .destructive) {
                            joined = nil
                            error = nil
                            Task { await store.signOut() }
                        }
                        .disabled(working)
                    }
                }
            }
            .navigationTitle("Account")
            .alert("Join with an invite", isPresented: $askingForInvite) {
                TextField("Paste the invite link", text: $invite)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Cancel", role: .cancel) {}
                Button("Join") { Task { await join() } }
                    .disabled(inviteLink.isEmpty)
            }
            .sheet(isPresented: $showFeedback) {
                FeedbackView(contact: store.accountState.email ?? "")
            }
            .refreshable {
                if store.waitingToJoin { await store.checkIfAdded { false } } else { await store.refreshAccount() }
            }
        }
    }

    private var joinWithInvite: some View {
        Button {
            askingForInvite = true
        } label: {
            HStack {
                Text("Join with an invite")
                if joining { Spacer(); ProgressView() }
            }
        }
        .disabled(working)
    }

    private var inviteLink: String { invite.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Signed out, sign in through the invite: a new person needs nothing
    /// else, and the server adds them as they sign in.
    private func join() async {
        let link = inviteLink
        guard !link.isEmpty else { return }
        joining = true
        defer { joining = false }
        if !store.accountState.signedIn {
            await signIn(invite: link)
            // Closed the sheet, or it failed (and says so).
            guard store.accountState.signedIn else { return }
        }
        working = true
        error = nil
        joined = nil
        defer { working = false }
        do {
            // After signing in too: it says which organization to show, and
            // whether the invite still worked.
            let result = try await store.join(invite: link)
            joined = result.joined ? "You joined \(result.organization.name)." : "You're in \(result.organization.name)."
            invite = ""
        } catch {
            self.error = LibraryStore.text(error)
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

    private func signIn(invite: String? = nil) async {
        working = true
        error = nil
        joined = nil
        defer { working = false }
        do {
            let start = try await store.beginSignIn(invite: invite)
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
