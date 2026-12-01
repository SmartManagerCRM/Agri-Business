/** Public privacy-policy page (needed by Google Play). Served only once the publisher details below are filled in. */
export const PRIVACY = { developer: '', contactEmail: '' };
const TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SmartManager Agri-Business – Privacy Policy</title>
<style>
:root{--g:#164B35;--l:#267A50;--bg:#F7FAF7;--ink:#23352A;--m:#5F7266}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif}
header{background:linear-gradient(135deg,#123f2d,#267A50);color:#fff;padding:28px 20px}header h1{margin:0;font-size:1.5rem}header p{margin:6px 0 0;opacity:.85}
main{max-width:820px;margin:0 auto;padding:20px}nav{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 18px}nav a{background:#fff;border:1px solid #dfe9e1;border-radius:999px;padding:6px 14px;color:var(--g);text-decoration:none;font-weight:600}
section{background:#fff;border:1px solid #dfe9e1;border-radius:18px;padding:20px 22px;margin:0 0 20px}h2{color:var(--g);margin:0 0 6px;font-size:1.3rem}h3{color:var(--l);margin:20px 0 4px;font-size:1.02rem}
ul{padding-inline-start:22px}li{margin:3px 0}table{border-collapse:collapse;width:100%;font-size:.93rem}th,td{border:1px solid #dfe9e1;padding:7px 9px;text-align:start;vertical-align:top}th{background:#EAF5EC}
.muted{color:var(--m);font-size:.9rem}footer{text-align:center;color:var(--m);font-size:.85rem;padding:10px 20px 30px}
</style></head><body>
<header><h1>SmartManager Agri-Business</h1><p>Privacy Policy · Politique de confidentialité · سياسة الخصوصية</p></header>
<main>
<nav><a href="#en">English</a><a href="#fr">Français</a><a href="#ar">العربية</a></nav>

<section id="en" lang="en"><h2>Privacy Policy</h2><p class="muted">Effective date: 1 December 2026 · App: SmartManager Agri-Business (package <code>com.smartmanager.agribusiness</code>) · Publisher: {{DEVELOPER}}</p>
<p>SmartManager Agri-Business is a business-management app for agricultural trading and cold-storage companies (stock, purchases, sales, crates, finance). This policy explains what data the app handles, why, and your choices. The app is intended for business users and is not directed at children.</p>

<h3>1. Data we handle</h3>
<table><tr><th>Data</th><th>Examples</th><th>Why</th></tr>
<tr><td>Account data</td><td>Business name and ID, your username, full name, role and permissions, a securely hashed password (we never store or see it in clear text), the license key/activation token</td><td>To sign you in, apply the permissions your business owner set, and verify your license</td></tr>
<tr><td>Business records you enter</td><td>Products, suppliers and customers (names, company, phone, e-mail, address, tax ID), purchases, receptions, stock and crates, warehouses, processing and packaging, market prices, sales orders, invoices, payments, expenses, exchange rates, employee accounts, notes</td><td>To provide the features of the app; this is your business data and you control it</td></tr>
<tr><td>Device and usage data</td><td>A random installation identifier, the device label (“Android”), registration and last-seen time, a log of actions (who changed what and when) and sync records</td><td>To limit the number of devices per license, let the owner revoke a lost device, keep an audit trail and prevent duplicate operations</td></tr>
<tr><td>Camera</td><td>Live camera image</td><td>Only to scan QR codes on crate labels. Images are processed on the device and are <b>not</b> saved or sent to us</td></tr></table>
<p>We do <b>not</b> collect your location, contacts, photos, files, microphone, advertising ID or payment-card data. The app contains <b>no advertising, no analytics and no third-party tracking SDKs</b>.</p>

<h3>2. How data is stored and protected</h3>
<ul><li><b>On your device:</b> records are kept in a local database and an outbox so the app works offline; sign-in tokens are kept in the Android secure storage. App backups to the cloud are disabled.</li>
<li><b>On our servers:</b> data is synchronised over encrypted HTTPS connections to our API (Cloudflare Workers) and stored in a PostgreSQL database hosted by Neon in the European Union (Frankfurt). Each business’s data is isolated by its business ID and access is controlled by role-based permissions.</li>
<li>Passwords are salted and hashed; accounts lock temporarily after repeated failed sign-ins. No method of storage is perfectly secure, but we apply reasonable technical safeguards.</li></ul>

<h3>3. Sharing</h3>
<p>We do not sell or rent your data and do not share it for advertising. Data is processed only by our infrastructure providers acting on our behalf (Cloudflare for request handling, Neon for database hosting). We may disclose data if required by law. Within your business, data is visible to the users your owner has authorised.</p>

<h3>4. Retention and deletion</h3>
<ul><li>Data is kept while your business’s license/account is active, because accounting and stock history must stay consistent.</li>
<li>Business owners can edit or delete records inside the app (some operations are reversed through correcting entries to keep stock history accurate), remove employee accounts, and revoke devices. Signing out removes cached data from the device; uninstalling the app removes all local data.</li>
<li><b>Request deletion of your account or business data</b> (or access to / correction of your data) by e-mailing <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a>. We will respond within 30 days and delete the data unless we must keep it by law. Employees should first contact their business owner, who is the controller of the business data.</li></ul>

<h3>5. Your rights</h3>
<p>Depending on your country (including Tunisia’s data-protection law and the EU GDPR), you may have the right to access, correct, delete, restrict or export your personal data and to object to processing. Contact us at the address above to exercise them.</p>

<h3>6. Children</h3><p>The app is not intended for people under 18 and we do not knowingly collect data from children.</p>
<h3>7. Changes</h3><p>If we change this policy we will update the date above and, for material changes, notify users in the app.</p>
<h3>8. Contact</h3><p>{{DEVELOPER}} · <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a></p></section>

<section id="fr" lang="fr"><h2>Politique de confidentialité</h2><p class="muted">Date d’effet : 1er décembre 2026 · Application : SmartManager Agri-Business · Éditeur : {{DEVELOPER}}</p>
<p>SmartManager Agri-Business est une application de gestion pour les entreprises de négoce agricole et de stockage frigorifique (stock, achats, ventes, caisses, finances). Elle s’adresse aux professionnels et non aux enfants.</p>
<h3>1. Données traitées</h3>
<ul><li><b>Compte :</b> nom et identifiant de l’entreprise, nom d’utilisateur, nom complet, rôle et droits, mot de passe haché (jamais stocké en clair), clé de licence.</li>
<li><b>Données métier saisies :</b> produits, fournisseurs et clients (nom, société, téléphone, e-mail, adresse, identifiant fiscal), achats, réceptions, stocks, caisses, entrepôts, transformation, emballage, prix du marché, commandes, factures, paiements, dépenses, salariés, notes.</li>
<li><b>Appareil et usage :</b> identifiant d’installation aléatoire, libellé de l’appareil (« Android »), dates d’enregistrement et de dernière activité, journal des actions et enregistrements de synchronisation — pour limiter le nombre d’appareils, révoquer un appareil perdu et tenir une piste d’audit.</li>
<li><b>Caméra :</b> uniquement pour lire les codes QR des étiquettes de caisses ; les images sont traitées sur l’appareil et ne sont ni enregistrées ni envoyées.</li></ul>
<p>Nous ne collectons <b>ni</b> localisation, contacts, photos, micro, identifiant publicitaire, <b>ni</b> données de carte bancaire. Aucune publicité, aucun outil d’analyse, aucun traceur tiers.</p>
<h3>2. Stockage et sécurité</h3>
<p>Sur l’appareil : base locale et file d’attente hors ligne ; jetons dans le stockage sécurisé Android ; sauvegarde cloud désactivée. Sur nos serveurs : transfert chiffré en HTTPS vers notre API (Cloudflare Workers), base PostgreSQL hébergée par Neon dans l’Union européenne (Francfort), données isolées par entreprise et contrôlées par des droits par rôle.</p>
<h3>3. Partage</h3><p>Aucune vente ni location de données, aucun partage publicitaire. Seuls nos hébergeurs (Cloudflare, Neon) traitent les données pour notre compte ; divulgation possible si la loi l’exige.</p>
<h3>4. Conservation et suppression</h3><p>Les données sont conservées tant que la licence de l’entreprise est active. Le propriétaire peut modifier ou supprimer des enregistrements dans l’application, supprimer des comptes et révoquer des appareils ; la déconnexion efface le cache local. Pour demander l’accès, la correction ou la <b>suppression de votre compte ou de vos données</b>, écrivez à <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a> ; réponse sous 30 jours.</p>
<h3>5. Vos droits</h3><p>Selon votre pays (loi tunisienne sur les données personnelles, RGPD), vous pouvez accéder à vos données, les corriger, les supprimer, les exporter ou vous opposer à leur traitement.</p>
<h3>6. Enfants · 7. Modifications · 8. Contact</h3><p>Application non destinée aux moins de 18 ans. Toute modification sera indiquée par la date ci-dessus. Contact : {{DEVELOPER}} · <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a></p></section>

<section id="ar" lang="ar" dir="rtl"><h2>سياسة الخصوصية</h2><p class="muted">تاريخ السريان: 1 ديسمبر 2026 · التطبيق: SmartManager Agri-Business · الناشر: {{DEVELOPER}}</p>
<p>SmartManager Agri-Business تطبيق لإدارة شركات التجارة الزراعية والتخزين المبرد (المخزون والمشتريات والمبيعات والصناديق والمالية). التطبيق موجّه لمستخدمي الأعمال وليس للأطفال.</p>
<h3>1. البيانات التي نعالجها</h3>
<ul><li><b>بيانات الحساب:</b> اسم المؤسسة ومعرّفها، اسم المستخدم والاسم الكامل والدور والصلاحيات، كلمة مرور مشفّرة بالتجزئة (لا تُخزَّن نصا واضحا)، مفتاح الترخيص.</li>
<li><b>بيانات العمل التي تدخلها:</b> المنتجات والموردون والزبائن (الاسم والشركة والهاتف والبريد والعنوان والمعرّف الجبائي)، المشتريات والاستلام والمخزون والصناديق والمخازن والمعالجة والتعبئة وأسعار السوق والطلبات والفواتير والمدفوعات والمصاريف والموظفون والملاحظات.</li>
<li><b>الجهاز والاستخدام:</b> معرّف تثبيت عشوائي، تسمية الجهاز («Android»)، وقت التسجيل وآخر ظهور، سجل الإجراءات وسجلات المزامنة — لتحديد عدد الأجهزة وإلغاء جهاز مفقود والاحتفاظ بسجل تدقيق.</li>
<li><b>الكاميرا:</b> فقط لقراءة رموز QR على ملصقات الصناديق؛ تُعالَج الصور على الجهاز ولا تُحفظ ولا تُرسل.</li></ul>
<p>لا نجمع الموقع ولا جهات الاتصال ولا الصور ولا الميكروفون ولا معرّف الإعلانات ولا بيانات بطاقات الدفع. لا توجد إعلانات ولا أدوات تحليل ولا متتبعات من أطراف ثالثة.</p>
<h3>2. التخزين والحماية</h3>
<p>على الجهاز: قاعدة بيانات محلية وطابور للعمل دون اتصال، ورموز الدخول في التخزين الآمن لأندرويد، والنسخ الاحتياطي السحابي معطّل. على خوادمنا: نقل مشفّر عبر HTTPS إلى واجهتنا (Cloudflare Workers) وقاعدة PostgreSQL مستضافة لدى Neon داخل الاتحاد الأوروبي (فرانكفورت)، مع عزل بيانات كل مؤسسة وصلاحيات حسب الدور.</p>
<h3>3. المشاركة</h3><p>لا نبيع بياناتك ولا نؤجرها ولا نشاركها للإعلانات. يعالجها فقط مزودو البنية التحتية لدينا (Cloudflare وNeon) نيابة عنا، وقد نفصح عنها إذا اقتضى القانون ذلك.</p>
<h3>4. الاحتفاظ والحذف</h3><p>نحتفظ بالبيانات ما دام ترخيص المؤسسة ساريا. يستطيع المالك تعديل السجلات أو حذفها داخل التطبيق وحذف الحسابات وإلغاء الأجهزة؛ وتسجيل الخروج يمسح التخزين المؤقت. لطلب الاطلاع على بياناتك أو تصحيحها أو <b>حذف حسابك أو بياناتك</b> راسلنا على <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a> وسنردّ خلال 30 يوما.</p>
<h3>5. حقوقك</h3><p>بحسب بلدك (قانون حماية المعطيات الشخصية التونسي، واللائحة الأوروبية GDPR) يحق لك الاطلاع على بياناتك وتصحيحها وحذفها وتصديرها والاعتراض على معالجتها.</p>
<h3>6. الأطفال · 7. التعديلات · 8. التواصل</h3><p>التطبيق غير موجّه لمن هم دون 18 عاما. سنحدّث التاريخ أعلاه عند أي تعديل. للتواصل: {{DEVELOPER}} · <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a></p></section>
</main><footer>© SmartManager Agri-Business</footer></body></html>
`;
export const privacyHtml = (): string | null => (PRIVACY.developer && PRIVACY.contactEmail ? TEMPLATE.replaceAll('{{DEVELOPER}}', PRIVACY.developer).replaceAll('{{CONTACT_EMAIL}}', PRIVACY.contactEmail) : null);
