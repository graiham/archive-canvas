import SwiftUI
import PhotosUI
import Photos
import CryptoKit
import UniformTypeIdentifiers

@main struct ArchiveCanvas: App {
    var body: some Scene { WindowGroup { Pilot() } }
}
struct Problem: LocalizedError {
    let message: String
    init(_ s:String){ message=s }
    var errorDescription:String? { message }
}
struct Proof: Equatable, Codable {
    let bytes:Int
    let sha256:String
}
final class Digester: @unchecked Sendable {
    private let lock=NSLock()
    private var hash=SHA256()
    private var size=0
    func feed(_ data:Data){
        lock.lock(); defer { lock.unlock() }
        hash.update(data:data); size += data.count
    }
    func result()->Proof {
        lock.lock(); defer { lock.unlock() }
        return Proof(bytes:size,sha256:hash.finalize().map{String(format:"%02x",$0)}.joined())
    }
}
func disk(_ url:URL) async throws -> Proof {
    try await Task.detached {
        let file=try FileHandle(forReadingFrom:url)
        defer { try? file.close() }
        let d=Digester()
        while let b=try file.read(upToCount:1048576), !b.isEmpty { d.feed(b) }
        return d.result()
    }.value
}
func original(_ r:PHAssetResource) async throws -> Proof {
    let d=Digester()
    let options=PHAssetResourceRequestOptions()
    options.isNetworkAccessAllowed=true
    return try await withCheckedThrowingContinuation { continuation in
        PHAssetResourceManager.default().requestData(for:r,options:options,dataReceivedHandler:{ d.feed($0) },completionHandler:{ error in
            if let error { continuation.resume(throwing:error) }
            else { continuation.resume(returning:d.result()) }
        })
    }
}
func exportOriginal(_ r:PHAssetResource,_ url:URL) async throws {
    let options=PHAssetResourceRequestOptions()
    options.isNetworkAccessAllowed=true
    try await withCheckedThrowingContinuation { (c:CheckedContinuation<Void,Error>) in
        PHAssetResourceManager.default().writeData(for:r,toFile:url,options:options){ error in
            if let error { c.resume(throwing:error) } else { c.resume() }
        }
    }
}
final class Direct: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping (URLRequest?)->Void){completionHandler(nil)}
}
func cloud(_ file:URL,_ endpoint:String,_ user:String,_ secret:String,_ expected:Proof) async throws {
    guard let base=URL(string:endpoint),base.scheme=="https",base.host != nil,base.user==nil,base.password==nil,base.query==nil,base.fragment==nil else { throw Problem("Use an HTTPS WebDAV folder URL.") }
    let session=URLSession(configuration:.ephemeral,delegate:Direct(),delegateQueue:nil)
    defer { session.finishTasksAndInvalidate() }
    var req=URLRequest(url:base.appendingPathComponent(file.lastPathComponent),cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:600)
    req.setValue("Basic "+Data((user+":"+secret).utf8).base64EncodedString(),forHTTPHeaderField:"Authorization")
    req.setValue("*",forHTTPHeaderField:"If-None-Match")
    req.httpMethod="PUT"
    let (_,put)=try await session.upload(for:req,fromFile:file)
    guard let code=(put as? HTTPURLResponse)?.statusCode,[200,201,204].contains(code) else { throw Problem("Upload unconfirmed. Source retained.") }
    req.httpMethod="GET"
    req.setValue(nil,forHTTPHeaderField:"If-None-Match")
    let (tmp,get)=try await session.download(for:req)
    defer { try? FileManager.default.removeItem(at:tmp) }
    guard (get as? HTTPURLResponse)?.statusCode==200,try await disk(tmp)==expected else { throw Problem("Remote read-back failed.") }
}
func assetFor(_ id:String) throws -> (PHAsset,PHAssetResource) {
    guard let a=PHAsset.fetchAssets(withLocalIdentifiers:[id],options:nil).firstObject,a.mediaType == .video,a.sourceType == .typeUserLibrary else { throw Problem("Unavailable or shared video. Skipped.") }
    let resources=PHAssetResource.assetResources(for:a)
    guard resources.count==1,let r=resources.first,r.type == .video else {throw Problem("Edited or multi-resource video skipped. Keep it in Photos.")}
    return (a,r)
}
struct Entry:Codable,Identifiable {
    var id=UUID()
    var file:String
    var state:String
    var note:String
    var proof:Proof?
    var color:Color {
        switch state {
        case "Distributed": return .green
        case "Physical only": return .red
        case "Cloud only": return .orange
        case "Selected": return Color(red:0.91,green:0.51,blue:0.42)
        default:return .gray
        }
    }
}
@MainActor struct Pilot:View {
    @State private var selection=[PhotosPickerItem]()
    @State private var folder:URL?
    @State private var picking=false, running=false, remote=false, remove=false, confirmed=false
    @State private var server="", user="", secret="", status=""
    @State private var rows=[Entry]()
    @State private var sizeOrder=false
    @State private var quick=false, asking=false
    @State private var goal=1
    @State private var decision:CheckedContinuation<Bool,Never>?
    @State private var warning=""
    func choose(_ value:Bool){let old=decision;decision=nil;old?.resume(returning:value)}
    func approve(_ text:String) async -> Bool {
        await withCheckedContinuation { c in decision=c; warning=text; asking=true }
    }
    private var history:URL { URL.applicationSupportDirectory.appendingPathComponent("checks.json") }
    var body:some View {
        NavigationStack {
            Form {
                Section("Original videos") {
                    PhotosPicker("Choose videos (\(selection.count))",selection:$selection,matching:.videos,photoLibrary:.shared())
                    Button(folder?.lastPathComponent ?? "Choose physical drive folder"){picking=true}
                    if folder != nil { Button("Clear drive selection"){folder=nil} }
                    Toggle("Independent WebDAV cloud",isOn:$remote)
                    if remote {
                        TextField("HTTPS folder URL",text:$server).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Account",text:$user).textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("App password",text:$secret)
                    }
                    Toggle("Go in size order",isOn:$sizeOrder)
                    if sizeOrder { Text("Measures every selected original before copying. This may download videos from iCloud.").font(.footnote) }
                    Toggle("Rolling deletion",isOn:$remove)
                    if remove {
                        Text("Approve each removal after verification. With one backup you may lose the only remaining copy.").foregroundStyle(.red)
                        Toggle("Stop at recovery target",isOn:$quick)
                        if quick {
                            Picker("Approved removals",selection:$goal){
                                ForEach([1,5,10,25],id: \.self){ n in Text("\(n) GB").tag(n) }
                            }
                        }
                    }
                    if folder != nil { Toggle("Drive is physical and separate from cloud",isOn:$confirmed) }
                    Text("Deletion affects synced devices and may be permanent. A synced folder is not an independent drive. Cloud checks download a temporary file.").font(.footnote)
                    Button(remove ? "Copy, verify and ask before removal" : "Copy and verify"){Task{await run()}}.disabled(selection.isEmpty || (folder==nil && !remote) || (folder != nil && !confirmed))
                }.disabled(running)
                Section("Last checks · source excluded"){
                    Text(status)
                    ForEach(rows){ row in
                        VStack(alignment:.leading){
                            Text(row.file).font(.caption)
                            Label(row.state,systemImage:"circle.fill").foregroundStyle(row.color)
                            Text(row.note).font(.footnote)
                            if let p=row.proof { Text("\(p.bytes) bytes · SHA-256 "+p.sha256).font(.caption2).textSelection(.enabled) }
                        }
                    }
                }
            }.navigationTitle("Archive Canvas")
            .alert("Remove this video from Photos?",isPresented:$asking){
                Button("Keep and stop",role:.cancel){choose(false)}
                Button("Delete from Photos",role:.destructive){choose(true)}
            } message:{Text(warning)}
            .fileImporter(isPresented:$picking,allowedContentTypes:[.folder]){ result in
                folder=try? result.get()
                confirmed=false
            }.onAppear{ if rows.isEmpty,let data=try? Data(contentsOf:history){rows=(try? JSONDecoder().decode([Entry].self,from:data)) ?? []} }
        }
    }
    func persist() throws {
        try FileManager.default.createDirectory(at:history.deletingLastPathComponent(),withIntermediateDirectories:true)
        try JSONEncoder().encode(rows).write(to:history,options:.atomic)
    }
    func run() async {
        guard !running else{return}
        running=true
        let scoped=folder?.startAccessingSecurityScopedResource() ?? false
        defer { quick=false; remove=false; if scoped {folder?.stopAccessingSecurityScopedResource()}; running=false; secret="" }
        let auth=await PHPhotoLibrary.requestAuthorization(for:.readWrite)
        guard auth == .authorized || auth == .limited else {status="Photos access required.";return}
        var approved=0
        var queue=selection
        if sizeOrder {
            var sizes=[String:Int]()
            do {
                for (n,item) in selection.enumerated() {
                    status="Measuring \(n+1) of \(selection.count)"
                    guard let id=item.itemIdentifier else {throw Problem("Unavailable selection")}
                    let (_,r)=try assetFor(id)
                    let proof=try await original(r)
                    sizes[id]=proof.bytes
                }
                queue.sort { (sizes[$0.itemIdentifier ?? ""] ?? 0) > (sizes[$1.itemIdentifier ?? ""] ?? 0) }
            } catch {status="Size check stopped. "+error.localizedDescription;return}
        }
        for (i,item) in queue.enumerated() {
            status="Checking \(i+1) of \(selection.count)"
            rows.insert(Entry(file:"Video \(i+1)",state:"Selected",note:"Copy pending"),at:0)
            do {
                guard let id=item.itemIdentifier else {throw Problem("No Photos identifier. Skipped.")}
                let (a,r)=try assetFor(id)
                let stamp=a.modificationDate
                let name=UUID().uuidString+"-"+(r.originalFilename as NSString).lastPathComponent
                rows[0].file=name
                let file=(folder ?? FileManager.default.temporaryDirectory).appendingPathComponent(name)
                defer {if folder==nil {try? FileManager.default.removeItem(at:file)}}
                try await exportOriginal(r,file)
                let proof=try await original(r)
                guard proof.bytes>0,try await disk(file)==proof else {throw Problem("Original mismatch. Keep source.")}
                rows[0].proof=proof
                if folder != nil {
                    rows[0].state="Physical only"
                    rows[0].note="At risk after source removal. Add an independent cloud copy."
                    try persist()
                }
                if remote {
                    try await cloud(file,server,user,secret,proof)
                    rows[0].state=folder==nil ? "Cloud only":"Distributed"
                    rows[0].note=folder==nil ? "Add a physical drive.":"Both copies matched. Photos retained."
                    try persist()
                }
                if remove {
                    let risk = rows[0].state=="Distributed" ? "Physical and cloud copies checked." : "WARNING: ONE VERIFIED BACKUP ONLY. Losing access could permanently lose this video."
                    let message = r.originalFilename+" • "+String(proof.bytes)+" bytes. "+risk+" This removes the item from synced devices, including album memberships. If over quota it may be irreversible."
                    guard await approve(message) else {status="Stopped. Current original retained.";return}

                    let (fresh,res)=try assetFor(id)
                    guard stamp != nil,fresh.modificationDate==stamp,res.originalFilename==r.originalFilename,fresh.canPerform(.delete),try await disk(file)==proof,try await original(res)==proof else {throw Problem("Source changed or disk unavailable. Deletion skipped.")}
                    try await PHPhotoLibrary.shared().performChanges {
                        PHAssetChangeRequest.deleteAssets([fresh] as NSArray)
                    }
                    approved += proof.bytes
                    rows[0].note="Photos accepted removal. Check sync and storage."
                    try persist()
                    if quick && approved >= goal*1000000000 {
                        status="Target reached in approved removals. Check actual iCloud free space and sync."
                        selection=[]
                        return
                    }
                }
            } catch {
                if rows[0].state=="Selected" {rows[0].state="Unverified"}
                rows[0].note += " • "+error.localizedDescription
                try? persist()
                status="Stopped. Review the last item before continuing."
                return
            }
            do {try persist()} catch {status="Could not save check history.";return}
        }
        selection=[]
        status="Checks complete. History shows status at copy time."
    }
}
