// Cigar Mart POS - Firebase Auth + Firestore sync (Spark plan; no Storage required)
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, setPersistence, browserLocalPersistence, onAuthStateChanged,
  signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentSingleTabManager,
  collection, doc, getDoc, getDocs, setDoc, deleteDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyC2F9-uo3kMIL0QG449ARVETVKlgWwSgCU",
  authDomain: "cigar-mart-pos.firebaseapp.com",
  projectId: "cigar-mart-pos",
  storageBucket: "cigar-mart-pos.firebasestorage.app",
  messagingSenderId: "211047440722",
  appId: "1:211047440722:web:6a90f274d1a8bba39a1a8b"
};
const OWNER_UID = "odPwm8llB2e8x27NSsH1rR1gaAf2";
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({tabManager: persistentSingleTabManager()})
});

const overlay = document.getElementById("firebaseGate");
const loginForm = document.getElementById("firebaseLoginForm");
const emailInput = document.getElementById("firebaseEmail");
const passwordInput = document.getElementById("firebasePassword");
const statusEl = document.getElementById("firebaseStatus");
const appStatus = document.getElementById("syncStatus");
let activeUser = null;
let syncTimer = null;
let syncing = false;

function status(message, isError = false) {
  if (statusEl) {
    statusEl.textContent = message;
    statusEl.style.color = isError ? "#b91c1c" : "#475569";
  }
  if (appStatus) appStatus.textContent = message;
}
function showGate(show) {
  if (overlay) overlay.style.display = show ? "flex" : "none";
}
function cleanRecord(record) {
  const copy = JSON.parse(JSON.stringify(record));
  // Images remain local on the device; Storage is not enabled on the free project.
  if (copy && typeof copy === "object") {
    if (Object.prototype.hasOwnProperty.call(copy, "foto")) delete copy.foto;
    if (Object.prototype.hasOwnProperty.call(copy, "qr")) delete copy.qr;
    if (copy.value && typeof copy.value === "object" &&
        Object.prototype.hasOwnProperty.call(copy.value, "qr")) {
      copy.value = {...copy.value};
      delete copy.value.qr;
    }
  }
  return copy;
}
function localSnapshot() {
  const p = window.CigarPOS;
  return p ? p.getState() : null;
}
function applyRemote(data) {
  const p = window.CigarPOS;
  if (!p || !data) return;
  const local = p.getState();
  const localPhotos = new Map((local.produk || []).map(item => [String(item.id), item.foto || ""]));
  data.produk = (data.produk || []).map(item => ({
    ...item,
    foto: item.foto || localPhotos.get(String(item.id)) || ""
  }));
  if (data.toko && local.toko && local.toko.qr) data.toko.qr = local.toko.qr;
  p.applyState(data);
}
function rootPath(uid) {
  return ["users", uid, "pos"];
}
function itemCollection(uid, name) {
  return collection(db, ...rootPath(uid), name, "items");
}
function docId(value, index) {
  if (value && typeof value === "object" && value.id !== undefined && value.id !== null) {
    return String(value.id);
  }
  return "item-" + index;
}
function recordsFromState(state) {
  return {
    produk: state.produk || [],
    riwayat: state.riwayat || [],
    pelanggan: (state.pelanggan || []).map((nama, i) => ({id: "customer-" + i, nama})),
    toko: [{id: "main", value: state.toko || {}}],
    saldo: [{id: "main", value: state.saldo || {}}],
    banks: state.banks || [],
    mutasi: state.mutasi || [],
    dana: state.dana || []
  };
}
async function replaceCollection(uid, name, records) {
  const col = itemCollection(uid, name);
  const wanted = new Map();
  records.forEach((record, index) => {
    const id = docId(record, index);
    wanted.set(id, cleanRecord(record));
  });
  // Safety: upsert current local records only. Do not delete cloud records
  // just because they are absent from this device's possibly stale snapshot.
  let batch = writeBatch(db);
  let count = 0;
  for (const [id, data] of wanted.entries()) {
    batch.set(doc(col, id), data);
    count++;
    if (count >= 400) {
      await batch.commit();
      batch = writeBatch(db);
      count = 0;
    }
  }
  if (count) await batch.commit();
}
async function uploadState(state) {
  if (!activeUser || !state || syncing) return;
  syncing = true;
  try {
    const groups = recordsFromState(state);
    for (const [name, records] of Object.entries(groups)) {
      await replaceCollection(activeUser.uid, name, records);
    }
    await setDoc(doc(db, ...rootPath(activeUser.uid), "meta"), {
      initialized: true,
      updatedAt: new Date().toISOString(),
      schemaVersion: 1
    }, {merge: true});
    status("Tersinkron ke cloud • " + new Date().toLocaleTimeString("id-ID"));
  } catch (error) {
    console.error("Firebase sync:", error);
    status("Belum tersinkron: " + (error.message || "periksa koneksi"), true);
    throw error;
  } finally {
    syncing = false;
  }
}
async function readGroup(uid, name) {
  const snap = await getDocs(itemCollection(uid, name));
  return snap.docs.map(d => ({_docId: d.id, ...d.data()}));
}
async function downloadState(uid) {
  const names = ["produk", "riwayat", "pelanggan", "toko", "saldo", "banks", "mutasi", "dana"];
  const groups = {};
  for (const name of names) groups[name] = await readGroup(uid, name);
  const unwrap = (name) => groups[name].map(({_docId, ...data}) => data);
  const mainToko = groups.toko.find(x => x._docId === "main");
  const mainSaldo = groups.saldo.find(x => x._docId === "main");
  return {
    produk: unwrap("produk"),
    riwayat: unwrap("riwayat"),
    pelanggan: groups.pelanggan.sort((a,b) => a._docId.localeCompare(b._docId)).map(x => x.nama),
    toko: mainToko ? mainToko.value : null,
    saldo: mainSaldo ? mainSaldo.value : null,
    banks: unwrap("banks"),
    mutasi: unwrap("mutasi"),
    dana: unwrap("dana")
  };
}
async function initializeUserData(user) {
  // Offline edits are intentionally held locally until a safe conflict-review
  // workflow is available. Never replace them with cloud data on next login.
  if (localStorage.getItem("cigar_pending_offline_sync") === "true") {
    status("Ada perubahan saat offline. Data lokal dipertahankan dan sinkronisasi ditahan agar tidak tertimpa. Buat backup sebelum melanjutkan.");
    return;
  }
  const metaRef = doc(db, ...rootPath(user.uid), "meta");
  // A cached/missing meta document is not proof that the cloud is empty.
  // Require a server read before deciding whether this is the first upload.
  const meta = await getDoc(metaRef, {source: "server"});
  if (!meta.exists() || !meta.data().initialized) {
    status("Menyiapkan data awal ke Firebase...");
    const state = localSnapshot();
    await uploadState(state);
    return;
  }
  status("Mengambil data dari cloud...");
  const remote = await downloadState(user.uid);
  applyRemote(remote);
  status("Data cloud berhasil dimuat.");
}
function scheduleSync() {
  if (!activeUser || localStorage.getItem("cigar_pending_offline_sync") === "true") return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => uploadState(localSnapshot()).catch(() => {}), 1200);
}
window.CigarFirebaseSync = {
  schedule: scheduleSync,
  getUser: () => activeUser
};

if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) return status("Isi email dan password.", true);
    const submit = loginForm.querySelector("button[type=submit]");
    submit.disabled = true;
    status("Memeriksa akun...");
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      status("Login gagal: " + (error.code || error.message), true);
    } finally {
      submit.disabled = false;
    }
  });
}
const logoutButton = document.getElementById("firebaseLogout");
if (logoutButton) logoutButton.addEventListener("click", async () => {
  if (confirm("Keluar dari akun kasir?")) await signOut(auth);
});

setPersistence(auth, browserLocalPersistence).catch(error => {
  console.warn("Auth persistence:", error);
});
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    activeUser = null;
    showGate(true);
    status("Silakan login dengan akun admin Firebase.");
    return;
  }
  if (user.uid !== OWNER_UID) {
    await signOut(auth);
    showGate(true);
    status("Akun ini tidak memiliki akses ke Cigar Mart POS.", true);
    return;
  }
  activeUser = user;
  showGate(true);
  status("Login berhasil. Menyiapkan sinkronisasi...");
  try {
    await initializeUserData(user);
    localStorage.setItem("cigar_admin_verified", "true");
    showGate(false);
  } catch (error) {
    console.error(error);
    if (!navigator.onLine && localStorage.getItem("cigar_admin_verified") === "true") {
      showGate(false);
      status("Mode offline: perubahan tersimpan di perangkat. Sambungkan internet lalu muat ulang untuk sinkronisasi.");
    } else {
      status("Gagal memuat Firestore: " + (error.message || "periksa Rules dan koneksi"), true);
    }
  }
});
window.addEventListener("online", () => {
  status("Internet kembali. Muat ulang aplikasi untuk menyambungkan Firebase dan menyinkronkan data.");
});
