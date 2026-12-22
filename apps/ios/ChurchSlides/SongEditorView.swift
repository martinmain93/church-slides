import SwiftUI

extension EditableSong {
    static var newSong: Self {
        .init(id: nil, title: "", bodyText: "", slideOrder: "", author: "", copyright: "", ccli: "", chartJson: nil)
    }
}

/// Keep the library and the version that were actually opened, not whatever
/// the most recent sync put on the screen while the person was typing.
struct SongEditorRequest: Identifiable {
    let id = UUID()
    let original: EditableSong
    /// Where the draft starts, when that isn't the stored song: a key the
    /// chart doesn't record yet. `original` stays as stored, so Save can tell
    /// another device's change from this one.
    var start: EditableSong?
    let organization: String?
    var openChords = false
    /// Opened from a service: says that it changes the library's song.
    var fromService: ServiceItem?
}

struct SongEditorView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    let start: EditableSong
    let organization: String?
    var openChords = false
    var fromService: ServiceItem?
    let saved: (String) -> Void
    /// The song as it was when the editor opened, or when "Keep mine" last
    /// took in another device's change.
    @State private var original: EditableSong
    @State private var draft: EditableSong
    @State private var discard = false
    @State private var theirs = false
    @State private var showChords = false
    @State private var problem: String?
    @State private var orderOpen = false

    /// Another song with this title, ignoring case and punctuation, so a
    /// second copy isn't made by mistake. Only asked while making a song or
    /// renaming one.
    private var sameTitle: String? {
        let wanted = Self.titleKey(draft.title)
        guard !wanted.isEmpty, wanted != Self.titleKey(original.title) else { return nil }
        return store.songs(matching: draft.title)
            .first { $0.id != original.id && Self.titleKey($0.title) == wanted }?
            .title
    }

    private static func titleKey(_ title: String) -> String {
        String(title.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(Character.init))
    }

    init(original: EditableSong, start: EditableSong? = nil, organization: String?, openChords: Bool = false, fromService: ServiceItem? = nil, saved: @escaping (String) -> Void) {
        _original = State(initialValue: original)
        self.start = start ?? original
        self.organization = organization
        self.openChords = openChords
        self.fromService = fromService
        self.saved = saved
        _draft = State(initialValue: start ?? original)
    }

    private var canEdit: Bool { organization == store.organizationId && store.permissions.editSongs }
    private var hasContent: Bool {
        !draft.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
        !draft.bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        editor
            // The keyboard's New Song and Find wait while this is open: either
            // would throw the editor and its unsaved words away.
            .onAppear { router.screensOpen += 1 }
            .onDisappear { router.screensOpen -= 1 }
    }

    private var editor: some View {
        NavigationStack {
            Group {
            if openChords {
                WordChordEditor(words: draft.bodyText, chart: $draft.chartJson)
            } else {
            Form {
                if !canEdit {
                    Text("You can no longer edit this library.")
                } else if let item = fromService {
                    Text(item.ownVersion
                        ? "This edits the song in your library. This service has its own version, which stays as it is."
                        : "This edits the song in your library, for every service.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section {
                    TextField("Title", text: $draft.title)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .accessibilityLabel("Song title")
                } footer: {
                    if let twin = sameTitle {
                        Text("There's already a song called \u{201C}\(twin)\u{201D} in the library.")
                    }
                }
                Section {
                    TextEditor(text: $draft.bodyText)
                        .frame(minHeight: 160)
                        .scrollContentBackground(.hidden)
                        .accessibilityLabel("Song words")
                        .onChange(of: draft.bodyText) { old, new in adoptPastedLyrics(old: old, new: new) }
                } header: { Text("Words") } footer: {
                    Text("Paste lyrics to split them into slides. [Verse 1] and a blank line still work.")
                }
                Section {
                    songKey
                    Button { showChords = true } label: { Label("Chords", systemImage: "music.note") }
                    .disabled(draft.bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    DisclosureGroup("Slide order", isExpanded: $orderOpen) {
                        TextField("As written", text: $draft.slideOrder)
                            .accessibilityLabel("Slide order")
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                        Text("For example: V1, C, V2, C.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    DisclosureGroup("Credits") {
                        TextField("Author", text: $draft.author)
                        TextField("Copyright", text: $draft.copyright)
                        TextField("CCLI song number", text: $draft.ccli)
                            .keyboardType(.numbersAndPunctuation)
                    }
                }
            }
            .scrollDismissesKeyboard(.immediately)
            .disabled(!canEdit)
            .navigationTitle(original.id == nil ? "New song" : "Edit song")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarBackground(.bar, for: .navigationBar)
            .navigationDestination(isPresented: $showChords) {
                WordChordEditor(words: draft.bodyText, chart: $draft.chartJson)
            }
            }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarBackground(.bar, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if draft == start { dismiss() } else { discard = true } }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).disabled(!canEdit || !hasContent || draft == start)
                }
            }
            .confirmationDialog("Someone changed this song on another device.", isPresented: $theirs, titleVisibility: .visible) {
                Button("Save mine over theirs") { keepMine() }
                Button("Keep theirs", role: .destructive) { dismiss() }
                Button("Keep editing", role: .cancel) {}
            }
            .confirmationDialog("Discard your changes?", isPresented: $discard, titleVisibility: .visible) {
                Button("Discard changes", role: .destructive) { dismiss() }
                Button("Keep editing", role: .cancel) {}
            }
            .planningError($problem)
        }
        .interactiveDismissDisabled(start != draft)
    }

    /// The key the chords are written in. Unset until someone chooses it.
    @ViewBuilder private var songKey: some View {
        let chosen = chartKey(chartJson: draft.chartJson)
        let choices = serviceKeyChoices(writtenKey: chosen)
        NavigationLink {
            KeyChoiceList(chosen: chosen, choices: choices, pick: chooseKey)
        } label: {
            HStack {
                Text("Chords written in")
                Spacer()
                Text(chosen ?? "Not set").foregroundStyle(chosen.map { KeyBadge.color($0) } ?? Color.secondary)
            }
        }
        if let id = original.id, canEdit {
            NavigationLink {
                KeyRangeView(songId: id, modeKey: chosen)
            } label: {
                Text("Keys that work")
            }
        }
    }

    private func chooseKey(_ key: String) {
        do {
            draft.chartJson = try chartWithKey(chartJson: draft.chartJson, key: key.isEmpty ? nil : key)
        } catch {
            problem = LibraryStore.text(error)
        }
    }

    /// A block of lyrics pasted into the words. A few typed characters are left as they are.
    /// A paste into a song that already has several slides is left where it landed.
    private func adoptPastedLyrics(old: String, new: String) {
        guard new.count >= old.count + 40 else { return }
        let lines = new.split(whereSeparator: \.isNewline).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        guard lines.count >= 4 else { return }
        let oldTrim = old.trimmingCharacters(in: .whitespacesAndNewlines)
        if severalSlides(oldTrim), keepsMostLines(oldTrim, in: new) { return }
        let arranged = arrangePastedLyrics(text: new)
        guard arranged.changed, arranged.body != new else { return }
        let body = arranged.body
        let order = arranged.slideOrder
        // The field finishes inserting the paste after this change, and can
        // write the original text back over the split. Put the split back
        // once that has settled.
        func show() {
            if draft.bodyText != body { draft.bodyText = body }
            if draft.slideOrder.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !order.isEmpty {
                draft.slideOrder = order
                orderOpen = true
            }
        }
        DispatchQueue.main.async {
            show()
            DispatchQueue.main.async {
                show()
                DispatchQueue.main.async { show() }
            }
        }
    }

    /// Blank lines, or more than one section tag, mean the song is already in slides.
    private func severalSlides(_ text: String) -> Bool {
        if text.contains("\n\n") { return true }
        let tags = text.split(whereSeparator: \.isNewline).filter { line in
            let t = line.trimmingCharacters(in: .whitespaces)
            return t.hasPrefix("[") && t.hasSuffix("]") && t.count > 2
        }
        return tags.count >= 2
    }

    /// The earlier lines are still in the field, so this was an insertion, not a replacement.
    private func keepsMostLines(_ old: String, in new: String) -> Bool {
        let lines = old.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard !lines.isEmpty else { return false }
        let kept = lines.filter { new.contains($0) }.count
        return kept * 2 > lines.count
    }

    private func save() {
        guard canEdit else { return }
        switch store.change({ try $0.saveEditedSong(original: original, draft: draft) }, songEdit: true) {
        case let .success(id):
            dismiss()
            saved(id)
        case let .failure(e):
            let text = LibraryStore.text(e)
            if text == Self.changedElsewhere { theirs = true } else { problem = text }
        }
    }

    /// The core's answer when a field changed here was also changed elsewhere.
    private static let changedElsewhere = "Someone else changed it on another device."

    /// Save this draft over the other device's change, after asking.
    private func keepMine() {
        guard let id = original.id, let current = try? store.library?.editableSong(id: id) else {
            problem = "That song is gone."
            return
        }
        // Only what was changed here goes over theirs: a field left alone
        // here takes their version.
        var mine = draft
        if draft.title == original.title { mine.title = current.title }
        if draft.bodyText == original.bodyText { mine.bodyText = current.bodyText }
        if draft.slideOrder == original.slideOrder { mine.slideOrder = current.slideOrder }
        if draft.author == original.author { mine.author = current.author }
        if draft.copyright == original.copyright { mine.copyright = current.copyright }
        if draft.ccli == original.ccli { mine.ccli = current.ccli }
        if draft.chartJson == original.chartJson { mine.chartJson = current.chartJson }
        original = current
        draft = mine
        save()
    }
}

/// The keys, on their own screen, so a tap cannot land on the lyric behind a menu.
struct KeyChoiceList: View {
    @Environment(\.dismiss) private var dismiss
    let chosen: String?
    let choices: [String]
    let pick: (String) -> Void

    var body: some View {
        List {
            Button("Not set") { pick(""); dismiss() }
            ForEach(rows, id: \.self) { keyRow($0) }
        }
        .navigationTitle("Chords written in")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var rows: [String] {
        var out: [String] = []
        func add(_ key: String) {
            if !out.contains(key) { out.append(key) }
        }
        if let chosen, !choices.contains(chosen) { add(chosen) }
        for key in serviceKeyChoices(writtenKey: "C") {
            add(key)
            if let minor = relativeMinor(key) { add(minor) }
        }
        return out
    }

    private func keyRow(_ key: String) -> some View {
        Button {
            pick(key)
            dismiss()
        } label: {
            HStack {
                Text(key).foregroundStyle(KeyBadge.color(key))
                Spacer()
                if key == chosen { Image(systemName: "checkmark") }
            }
        }
    }
}

/// The keys, as pairs: each major beside its relative minor. A tall phone
/// scrolls that as two columns. Sideways, the same pairs sit in two rows.
private struct KeyPairPicker: View {
    var showNumbers: Bool
    var choose: (String) -> Void
    var useNumbers: () -> Void
    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.dismiss) private var dismiss

    private var pairs: [(major: String, minor: String)] {
        serviceKeyChoices(writtenKey: nil).compactMap { major in
            guard let minor = relativeMinor(major) else { return nil }
            return (major, minor)
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if showNumbers {
                        Button("Numbers", action: useNumbers)
                            .buttonStyle(.bordered)
                    }
                    if vertical == .compact {
                        wide
                    } else {
                        tall
                    }
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("Chords written in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
        .presentationDragIndicator(.visible)
    }

    private var tall: some View {
        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
            ForEach(pairs.flatMap { [$0.major, $0.minor] }, id: \.self) { key in
                keyButton(key, diameter: 64)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private var wide: some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 6)
        return LazyVGrid(columns: columns, spacing: 8) {
            ForEach(pairs, id: \.major) { pair in
                HStack(spacing: 4) {
                    keyButton(pair.major, diameter: 40)
                    keyButton(pair.minor, diameter: 40)
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func keyButton(_ key: String, diameter: CGFloat) -> some View {
        Button {
            choose(key)
        } label: {
            Text(key)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.white)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .frame(width: diameter, height: diameter)
                .background(KeyBadge.color(key), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(key)
    }
}

private func relativeMinor(_ major: String) -> String? {
    switch major {
    case "C": "Am"
    case "Db": "Bbm"
    case "D": "Bm"
    case "Eb": "Cm"
    case "E": "C#m"
    case "F": "Dm"
    case "F#": "D#m"
    case "G": "Em"
    case "Ab": "Fm"
    case "A": "F#m"
    case "Bb": "Gm"
    case "B": "G#m"
    default: nil
    }
}

/// Work in the written chart, even when opened from a service in another key.
/// Only Save in the parent commits the chart and the rest of the draft.
private struct FlatChordWord: Identifiable {
    let id: String
    let line: UInt32
    let word: UInt32
    let text: String
    let chords: String
    let breakBefore: String
}

private struct WordChordEditor: View {
    let words: String
    @Binding var chart: String?
    @State private var selected: Int?
    @State private var holding: String?
    @State private var typed = ""
    @State private var pickingKey = false
    @State private var expanded: Int?
    @State private var problem: String?
    @FocusState private var typing: Bool

    private var readLines: Result<[EditChordLine], Error> { Result { try chordEditLines(body: words, chartJson: chart) } }
    private var lines: [EditChordLine] { (try? readLines.get()) ?? [] }
    private var flat: [FlatChordWord] {
        var out: [FlatChordWord] = []
        for (lineIndex, line) in lines.enumerated() {
            for (wordIndex, word) in line.words.enumerated() {
                let breakBefore = wordIndex == 0 && lineIndex > 0 ? (line.section.isEmpty ? "line" : "section") : "none"
                out.append(FlatChordWord(id: "\(lineIndex)-\(wordIndex)", line: UInt32(lineIndex), word: UInt32(wordIndex), text: word.text, chords: word.chords, breakBefore: breakBefore))
            }
        }
        return out
    }
    private var songKey: String? { chartKey(chartJson: chart) }
    private var usesNumbers: Bool { songKey == nil || chartNotation(chart) == "numbers" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if !typing, let problem { Text(problem).foregroundStyle(.red) }
                if case .failure(let error) = readLines {
                    Text(LibraryStore.text(error)).foregroundStyle(.secondary)
                } else if lines.isEmpty {
                    Text("Add words to the song first.").foregroundStyle(.secondary)
                } else {
                    Text("Tap a word, then a chord. The same chord again moves on.").font(.subheadline).foregroundStyle(.secondary)
                    ForEach(Array(lines.enumerated()), id: \.offset) { lineIndex, line in
                        if !line.section.isEmpty {
                            Text(line.section.capitalized).font(.footnote.bold()).padding(.top, 8)
                        }
                        WordFlow(spacing: 4) {
                            ForEach(Array(line.words.enumerated()), id: \.offset) { wordIndex, word in
                                let id = "\(lineIndex)-\(wordIndex)"
                                let on = selected == flat.firstIndex { $0.id == id }
                                Button {
                                    holding = nil
                                    typed = ""
                                    problem = nil
                                    selected = flat.firstIndex { $0.id == id }
                                } label: {
                                    VStack(alignment: .leading, spacing: 1) {
                                        // A filled chip in the chord's colour, as in the computer's editor.
                                        Text(shown(word.chords).isEmpty ? " " : shown(word.chords))
                                            .font(.subheadline.bold())
                                            .foregroundStyle(.white)
                                            .padding(.horizontal, word.chords.isEmpty ? 0 : 5)
                                            .background(
                                                word.chords.isEmpty ? Color.clear : chordSwatch(String(word.chords.split(separator: " ").first ?? "")),
                                                in: RoundedRectangle(cornerRadius: 5)
                                            )
                                        Text(word.text).foregroundStyle(.primary)
                                    }
                                    .padding(.horizontal, 4).frame(minHeight: 44, alignment: .leading)
                                    .background(on ? Color.accentColor.opacity(0.18) : .clear, in: RoundedRectangle(cornerRadius: 6))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(word.text)
                                .accessibilityValue(word.chords.isEmpty ? "No chord" : shown(word.chords))
                                .accessibilityIdentifier("chordWord-\(lineIndex)-\(wordIndex)")
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding()
        }
        .navigationTitle("Chords")
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) { if selected != nil { palette } }
        .sheet(isPresented: $pickingKey) {
            KeyPairPicker(showNumbers: songKey == nil, choose: { choose($0) }, useNumbers: { useNumbers() })
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: selected)
        .focusable()
        .onKeyPress(phases: .down) { press in
            guard !typing, let digit = press.characters.first, let n = Int(String(digit)), (1...7).contains(n) else { return .ignored }
            if let basic = column(n) { stamp(basic) }
            return .handled
        }
    }

    private func column(_ degree: Int) -> String? {
        if songKey == nil { return String(degree) }
        return chordPalette(key: songKey ?? "", used: usedChords()).first { $0.degree == UInt32(degree) }?.basic
    }

    private func usedChords() -> [String] {
        flat.flatMap { $0.chords.split(separator: " ").map(String.init) }
    }

    private struct NumCol {
        var basic: String
        var alts: [String]
        var pitch: Int
    }

    /// The seven numbers, plus any chord already on the song that is not one of them.
    private func numberPalette() -> [NumCol] {
        // Bare numbers take the quality of whatever key is chosen later.
        let basics = [("1", 0), ("2", 2), ("3", 4), ("4", 5), ("5", 7), ("6", 9), ("7", 11)]
        var columns = basics.map { NumCol(basic: $0.0, alts: [], pitch: $0.1) }
        var seen = Set(basics.map(\.0))
        for part in usedChords() where !seen.contains(part) {
            seen.insert(part)
            if let degree = numberDegree(part) {
                columns[degree - 1].alts.append(part)
                columns[degree - 1].alts.sort { numberSimplicity($0) < numberSimplicity($1) }
            } else {
                columns.append(NumCol(basic: part, alts: [], pitch: numberPitch(part) ?? 99))
            }
        }
        return columns.sorted { $0.pitch < $1.pitch }
    }

    private func numberPitch(_ symbol: String) -> Int? {
        let chars = Array(symbol)
        var i = 0
        var shift = 0
        if let first = chars.first, "b♭".contains(first) { shift = -1; i = 1 }
        else if let first = chars.first, "#♯".contains(first) { shift = 1; i = 1 }
        guard i < chars.count, let degree = chars[i].wholeNumberValue, (1...7).contains(degree) else { return nil }
        let offsets = [0, 0, 2, 4, 5, 7, 9, 11]
        return (offsets[degree] + shift + 12) % 12
    }

    private func numberDegree(_ symbol: String) -> Int? {
        let chars = Array(symbol)
        var i = 0
        if let first = chars.first, "b#♭♯".contains(first) { return nil }
        guard i < chars.count, let degree = chars[i].wholeNumberValue, (1...7).contains(degree) else { return nil }
        return degree
    }

    private func numberSimplicity(_ symbol: String) -> Int {
        var suffix = symbol
        if let first = suffix.first, "#b♭♯".contains(first) { suffix.removeFirst() }
        if let first = suffix.first, first.isNumber { suffix.removeFirst() }
        if suffix.isEmpty || suffix == "m" || suffix == "dim" { return 0 }
        if suffix.contains("sus") { return 8 }
        return 16 + suffix.count
    }

    private func shown(_ chords: String) -> String {
        guard usesNumbers, let key = songKey else { return chords }
        return chords.split(separator: " ").map { numberLabel(String($0), key: key) }.joined(separator: " ")
    }

    private func numberLabel(_ symbol: String, key: String) -> String {
        let n = chordNumber(symbol: symbol, key: key)
        guard n.count == 1, n.first?.isNumber == true else { return n }
        var rest = Substring(symbol)
        guard let root = rest.first, "ABCDEFG".contains(root) else { return n }
        rest = rest.dropFirst()
        if let mark = rest.first, "#b".contains(mark) { rest = rest.dropFirst() }
        let quality = rest.split(separator: "/").first.map(String.init) ?? ""
        return quality.isEmpty ? n : n + quality
    }

    @ViewBuilder private var palette: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                if let key = songKey {
                    Button(key) { pickingKey = true }
                        .font(.subheadline.bold())
                        .foregroundStyle(KeyBadge.color(key))
                        .buttonStyle(.plain)
                        .accessibilityLabel("Key \(key). Change key")
                } else {
                    Button("Pick a key") { pickingKey = true }
                        .buttonStyle(.borderedProminent)
                        .accessibilityLabel("Pick a key")
                }
                if songKey != nil {
                    Picker("Chord names", selection: Binding(
                        get: { chartNotation(chart) == "numbers" ? "numbers" : "letters" },
                        set: { chart = chartSettingNotation(chart, $0) }
                    )) {
                        Text("Chords").tag("letters")
                        Text("Numbers").tag("numbers")
                    }
                    .pickerStyle(.segmented)
                    .accessibilityLabel("Chord names")
                }
            }
            ScrollView(.horizontal, showsIndicators: true) {
                HStack(alignment: .bottom, spacing: 6) {
                    if songKey == nil {
                        ForEach(Array(numberPalette().enumerated()), id: \.offset) { _, column in
                            VStack(spacing: 4) {
                                ForEach(column.alts.reversed(), id: \.self) { alt in
                                    chordButton(alt, label: alt, tall: false)
                                }
                                chordButton(column.basic, label: column.basic, tall: true)
                            }
                        }
                    } else {
                        let columns = chordPalette(key: songKey ?? "", used: usedChords())
                        ForEach(Array(columns.enumerated()), id: \.offset) { index, column in
                            VStack(spacing: 4) {
                                let alts = column.alts
                                if alts.count > 3 {
                                    Button { expanded = expanded == index ? nil : index } label: { Image(systemName: "chevron.up.chevron.down") }
                                        .frame(width: 44, height: 28)
                                        .accessibilityLabel(expanded == index ? "Show fewer chords" : "Show more chords")
                                }
                                ForEach((alts.count > 3 && expanded != index ? Array(alts.prefix(3)) : alts).reversed(), id: \.self) { alt in
                                    chordButton(alt, label: usesNumbers ? numberLabel(alt, key: songKey ?? "") : alt, tall: false)
                                }
                                chordButton(column.basic, label: usesNumbers ? numberLabel(column.basic, key: songKey ?? "") : column.basic, tall: true)
                            }
                        }
                    }
                }
            }
            // A typed chord that can't be read says so here, by the field.
            if typing, let problem { Text(problem).font(.footnote).foregroundStyle(.red) }
            HStack {
                let hasChord = selected.map { flat.indices.contains($0) && !flat[$0].chords.isEmpty } ?? false
                Button("Remove", role: .destructive, action: clearSelected).disabled(!hasChord)
                TextField("Type a chord", text: $typed)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(6)
                    .background(Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                    .focused($typing)
                    .submitLabel(.done)
                    .onSubmit {
                    let trimmed = typed.trimmingCharacters(in: .whitespaces)
                    // Kept in the field if it can't be read, to be corrected.
                    if !trimmed.isEmpty, stamp(trimmed) { typed = "" }
                }
            }
        }
        .padding()
        .background(.bar)
    }

    private func chordButton(_ symbol: String, label: String, tall: Bool) -> some View {
        Button { stamp(symbol) } label: {
            Text(label).font(tall ? .body.bold() : .caption.bold()).foregroundStyle(.white)
                .lineLimit(1).minimumScaleFactor(0.6)
                .frame(width: 44, height: tall ? 40 : 28)
                .background(chordSwatch(symbol), in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chord-\(symbol)")
    }

    @discardableResult
    private func stamp(_ symbol: String) -> Bool {
        guard let index = selected, flat.indices.contains(index) else { return false }
        let word = flat[index]
        let placed = spellChord(symbol: symbol, key: songKey ?? "")
        let here = word.chords.isEmpty ? nil : word.chords
        if shouldStamp(holding: holding, chordHere: here, breakBefore: word.breakBefore, chord: placed) {
            do {
                chart = try placeWordChord(body: words, chartJson: chart, line: word.line, word: word.word, symbols: placed)
                problem = nil
            } catch { problem = LibraryStore.text(error); return false }
        }
        holding = placed
        if index + 1 < flat.count { selected = index + 1 }
        return true
    }

    private func clearSelected() {
        guard let index = selected, flat.indices.contains(index) else { return }
        let word = flat[index]
        do { chart = try placeWordChord(body: words, chartJson: chart, line: word.line, word: word.word, symbols: "") }
        catch { problem = LibraryStore.text(error) }
        holding = nil
    }

    private func choose(_ key: String) {
        pickingKey = false
        do {
            chart = try chartWithKey(chartJson: chart, key: key)
            chart = chartSettingNotation(chart, "letters")
        } catch { problem = LibraryStore.text(error) }
    }

    private func useNumbers() {
        pickingKey = false
        chart = chartSettingNotation(chart, "numbers")
    }
}

private func chordSwatch(_ symbol: String) -> Color {
    let trimmed = symbol.trimmingCharacters(in: .whitespaces)
    var rest = Substring(trimmed)
    if let mark = rest.first, "b#♭♯".contains(mark) { rest = rest.dropFirst() }
    switch rest.first {
    case "1": return KeyBadge.color("C")
    case "2": return KeyBadge.color("D")
    case "3": return KeyBadge.color("E")
    case "4": return KeyBadge.color("F")
    case "5": return KeyBadge.color("G")
    case "6": return KeyBadge.color("A")
    case "7": return KeyBadge.color("B")
    default: return KeyBadge.color(rootOf(trimmed))
    }
}

private func rootOf(_ symbol: String) -> String {
    let trimmed = symbol.trimmingCharacters(in: .whitespaces)
    guard let first = trimmed.first, "ABCDEFG".contains(first) else { return "C" }
    var root = String(first)
    if let mark = trimmed.dropFirst().first, mark == "#" || mark == "b" { root.append(mark) }
    return root
}

private func chartNotation(_ json: String?) -> String? {
    guard let json, let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return obj["notation"] as? String
}

/// A chart this version can't read is left exactly as it is.
private func chartSettingNotation(_ json: String?, _ notation: String) -> String? {
    let stored = json.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || $0 == "null" ? nil : $0 }
    let read = stored.flatMap { $0.data(using: .utf8) }.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    if stored != nil, read == nil { return json }
    var obj = read ?? [:]
    if obj["version"] == nil {
        obj["version"] = 1
        obj["key"] = NSNull()
        obj["tempo"] = NSNull()
        obj["time"] = NSNull()
        obj["sections"] = [] as [Any]
    }
    obj["notation"] = notation
    guard let data = try? JSONSerialization.data(withJSONObject: obj), let text = String(data: data, encoding: .utf8) else { return json }
    return text
}

