<template>
	<div class="kyc-review">
		<!-- ── Signed out ─────────────────────────────────────── -->
		<template v-if="!session">
			<v-notice v-if="expired" type="warning">
				Your review session timed out and was signed out automatically. Sign in
				again to continue — this is deliberate, so that decisions are never
				recorded against a session left open from an earlier sitting.
			</v-notice>

			<v-notice type="info">
				Sign in with your Supabase admin account to view identity documents.
				This is separate from your Directus login so that each reviewer's
				access is recorded individually.
			</v-notice>
			<div class="signin">
				<v-input v-model="email" placeholder="Admin email" autocomplete="username" />
				<v-input
					v-model="password"
					type="password"
					placeholder="Password"
					autocomplete="current-password"
					@keyup.enter="signIn"
				/>
				<v-button :loading="authBusy" :disabled="!email || !password" @click="signIn">
					Sign in
				</v-button>
			</div>
			<v-notice v-if="authError" type="danger">{{ authError }}</v-notice>
		</template>

		<!-- ── Signed in ──────────────────────────────────────── -->
		<template v-else>
			<!-- WHO IS BEING REVIEWED. Must come first: a reviewer asked to make an
			     identity decision about three UUIDs nearly approved the wrong
			     performer on 2026-11-22. -->
			<v-notice v-if="subjectLoaded" type="info" class="subject">
				<div class="subject-lines">
					<span class="subject-label">Reviewing</span>
					<strong class="subject-stage">{{ subject.stageName || '— no stage name on file —' }}</strong>
					<span class="subject-full">
						Name on record:
						<strong>{{ subject.fullName || '— no full name on file —' }}</strong>
					</span>
				</div>
			</v-notice>

			<v-notice v-else-if="subjectError" type="danger">
				<strong>Could not load this performer's name.</strong>
				{{ subjectError }}
				<br />The record below is identified only by UUID. Do not approve or
				reject until you are certain whose profile this is.
			</v-notice>

			<v-notice v-else type="info">Loading performer…</v-notice>

			<!-- The photos clients will see. Public Cloudinary images, so unlike the
			     NIC they need no presigned URL and write no access-log row. -->
			<div v-if="subjectLoaded" class="photos">
				<div v-for="p in photos" :key="p.label" class="photo">
					<strong>{{ p.label }}</strong>
					<v-notice v-if="!p.url" type="warning">Not uploaded.</v-notice>
					<a v-else :href="p.url" target="_blank" rel="noopener noreferrer">
						<img :src="p.url" :alt="p.label" />
					</a>
				</div>
			</div>

			<v-notice v-if="mediaError" type="danger">
				<strong>Could not load the performance photos.</strong> {{ mediaError }}
			</v-notice>

			<!-- Links, not embedded players: the admin panel's content policy blocks
			     other sites' frames, and performers use more than YouTube. -->
			<div v-if="subjectLoaded" class="videos">
				<div v-for="v in videos" :key="v.label" class="video">
					<strong>{{ v.label }}</strong>
					<v-notice v-if="!v.url" type="warning">Not provided.</v-notice>
					<a v-else-if="v.safe" :href="v.url" target="_blank" rel="noopener noreferrer">{{ v.url }}</a>
					<v-notice v-else type="danger">Not a web link: {{ v.url }}</v-notice>
				</div>
			</div>

			<!-- WHO IS ACTING. Deliberately a prominent notice and not grey chrome:
			     this session, not the Directus login, is what sensitive_asset_access_log
			     and the approval signature are attributed to. -->
			<v-notice type="warning" class="acting">
				<div class="acting-row">
					<span>
						Decisions and document views will be recorded as
						<strong>{{ session.user.email }}</strong>
						<template v-if="sessionRemaining > 0">
							· session ends in {{ sessionRemainingLabel }}
						</template>
					</span>
					<v-button x-small secondary @click="signOut">Sign out</v-button>
				</div>
			</v-notice>

			<v-notice v-if="!nicHash" type="warning">
				<strong>No NIC hash on file.</strong>
				This record cannot leave <code>pending</code> — the
				<code>talent_identity_complete_when_submitted_check</code> constraint
				requires nic_hash, nic_last_four and both document keys. The talent must
				re-enter their NIC number; it is never stored in raw form, so it cannot
				be repaired server-side.
			</v-notice>

			<v-notice v-if="nicLastFour" type="info">
				NIC ending <strong>{{ nicLastFour }}</strong> · status
				<strong>{{ kycStatus || 'unknown' }}</strong>
			</v-notice>

			<!-- The server matched the date against the NUMBER TYPED, not the card in the
			     photo. Someone can type a number that suits a false date, so the
			     comparison with the photo is the reviewer's. -->
			<v-notice v-if="nicCheckError" type="danger">
				<strong>Could not load the date of birth.</strong> {{ nicCheckError }}
				Do not approve until you can compare it with the NIC.
			</v-notice>
			<v-notice v-else-if="nicCheck" :type="nicCheck.matches ? 'info' : 'warning'">
				<div class="subject-lines">
					<span>
						Date of birth entered:
						<strong>{{ nicCheck.dateOfBirth || '— none on file —' }}</strong>
					</span>
					<span v-if="nicCheck.matches">It matches the NIC number they typed.</span>
					<span v-else>It has not been checked against their NIC number.</span>
					<span v-if="nicCheck.blocked > 0">
						Refused before this because the two did not match:
						<strong>{{ nicCheck.blocked }} {{ nicCheck.blocked === 1 ? 'time' : 'times' }}</strong>
					</span>
					<strong>Check that the card in the photo shows this date and ends in these digits.</strong>
				</div>
			</v-notice>

			<!-- A warning, never a block: someone who has put the problem right is
			     allowed a second chance. -->
			<v-notice v-if="priorError" type="danger">
				<strong>Could not check for an earlier rejection.</strong> {{ priorError }}
			</v-notice>
			<v-notice v-else-if="prior" type="warning">
				<strong>This NIC was rejected on {{ prior.on }}: {{ prior.reason }}</strong>
				<br />That profile has since been deleted. Check that the problem has been put right.
			</v-notice>

			<div class="docs">
				<div v-for="doc in docs" :key="doc.side" class="doc">
					<div class="doc-head">
						<strong>{{ doc.label }}</strong>
						<span v-if="doc.remaining > 0" class="ttl">expires in {{ doc.remaining }}s</span>
					</div>

					<v-notice v-if="!doc.objectKey" type="warning">Not uploaded.</v-notice>

					<template v-else>
						<v-button
							v-if="doc.remaining <= 0"
							:loading="doc.busy"
							small
							@click="load(doc.side)"
						>
							{{ doc.url ? 'Reload document' : 'Load document' }}
						</v-button>

						<v-notice v-if="doc.error" type="danger">{{ doc.error }}</v-notice>

						<template v-if="doc.remaining > 0 && doc.url">
							<iframe v-if="doc.isPdf" :src="doc.url" class="viewer" />
							<img v-else :src="doc.url" class="viewer" alt="" />
							<a :href="doc.url" target="_blank" rel="noopener noreferrer">Open in new tab</a>
						</template>
					</template>
				</div>
			</div>

			<div class="decision">
				<h3>Decision</h3>

				<v-notice v-if="result" :type="result.ok ? 'success' : 'danger'">
					{{ result.message }}
					<template v-if="result.ok">
						<br />The form above still shows the old values — refresh the page to see them update.
					</template>
				</v-notice>

				<template v-else>
					<v-notice v-if="!bothSeenRecently" type="warning">
						Load both sides of the NIC before approving. The server checks this
						independently and will refuse otherwise.
					</v-notice>

					<div v-if="!rejecting" class="actions">
						<v-button :loading="busy" :disabled="!bothSeenRecently" @click="submit('approve')">
							Approve
						</v-button>
						<v-button secondary :disabled="busy" @click="rejecting = true">
							Reject…
						</v-button>
					</div>

					<div v-else class="reject-form">
						<p class="hint">The talent receives the wording shown under each reason.</p>

						<div v-for="r in REASONS" :key="r.value" class="reason">
							<label>
								<input type="radio" name="reason" :value="r.value" v-model="reason" />
								<strong>{{ r.label }}</strong>
							</label>
							<p class="sentence">{{ r.sentence || '(the note below is the whole message)' }}</p>
						</div>

						<v-input
							v-model="note"
							:placeholder="noteRequired ? 'Note (required for this reason)' : 'Note (optional)'"
						/>
						<p v-if="noteRequired" class="hint">
							This reason says nothing actionable on its own, so a note is required.
						</p>

						<v-notice v-if="error" type="danger">{{ error }}</v-notice>

						<div class="actions">
							<v-button secondary :disabled="busy" @click="rejecting = false; error = ''">
								Cancel
							</v-button>
							<v-button
								kind="danger"
								:loading="busy"
								:disabled="!reason || (noteRequired && !note.trim())"
								@click="submit('reject')"
							>
								Confirm rejection
							</v-button>
						</div>
					</div>

					<v-notice v-if="error && !rejecting" type="danger">{{ error }}</v-notice>
				</template>
			</div>

			<p class="footnote">
				Every load writes a row to <code>sensitive_asset_access_log</code> before
				the URL is issued. Links expire after 120 seconds.
			</p>
		</template>
	</div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';

defineProps<{ value?: string | null }>();

// This panel never writes its own field. It renders its own inputs (email,
// password, rejection radios), whose native DOM events bubble to the root
// div. Without these two lines Vue binds Directus's field listeners to that
// root as native listeners, Directus reads a bubbled Event as the new value,
// and the next Save writes `{"isTrusted":true,...}` into nic_storage_bucket —
// which permanently breaks r2-deliver's bucket match for that talent.
// Happened to talent_identity 3d387c5b on 2026-09-26. Do not remove.
defineOptions({ inheritAttrs: false });
defineEmits<{ input: [value: string | null] }>();

// Sibling field values. Since Directus 10.12 the injected ref must be
// re-wrapped in a computed inside setup(), or it reads as an empty object.
const valuesRef = inject<any>('values', ref({}));
const values = computed<Record<string, any>>(() => valuesRef.value ?? {});

const nicHash = computed(() => values.value.nic_hash);
const nicLastFour = computed(() => values.value.nic_last_four);
const kycStatus = computed(() => values.value.kyc_status);

// ── Auth ────────────────────────────────────────────────────────────
const session = ref<Session | null>(null);
const email = ref('');
const password = ref('');
const authError = ref('');
const authBusy = ref(false);

// The panel's Supabase session — NOT the Directus login — is what
// sensitive_asset_access_log and the approval signature are attributed to.
// A session persisted from an earlier sitting silently files the next
// reviewer's work under the previous person. That happened on 2026-11-22:
// a decision and four document loads were recorded against admin.001.
//
// Decided 2026-12-17: expire the session on a timer rather than comparing the
// Directus user against the Supabase user. Those two legitimately differ while
// Praveen reviews from the shared `admin@` Directus account, so an equality
// guard would lock out the only reviewer who cannot have his own seat.
const PANEL_SESSION_MAX_MS = 60 * 60 * 1000;
const SIGNED_IN_AT_KEY = 'en4-kyc-review-signed-in-at';

const signedInAt = ref<number | null>(null);
const expired = ref(false);
let expiring = false;

const sessionRemaining = computed(() => {
	if (!session.value || signedInAt.value === null) return 0;
	return Math.max(0, Math.ceil((signedInAt.value + PANEL_SESSION_MAX_MS - now.value) / 1000));
});

const sessionRemainingLabel = computed(() => {
	const s = sessionRemaining.value;
	const m = Math.floor(s / 60);
	return m >= 1 ? `${m} min` : `${s}s`;
});

function readSignedInAt(): number | null {
	const raw = window.localStorage.getItem(SIGNED_IN_AT_KEY);
	if (!raw) return null;
	const t = Number(raw);
	return Number.isFinite(t) ? t : null;
}

// Returns true if the session was stale and has been signed out.
async function expireIfStale(): Promise<boolean> {
	if (!session.value || expiring) return false;
	const startedAt = signedInAt.value;
	// A missing timestamp means the session predates this build. Treat it as
	// stale: that is exactly the sticky session this change exists to kill.
	if (startedAt === null || Date.now() - startedAt >= PANEL_SESSION_MAX_MS) {
		expiring = true;
		await signOut();
		expired.value = true;
		expiring = false;
		return true;
	}
	return false;
}

async function signIn() {
	authBusy.value = true;
	authError.value = '';
	expired.value = false;
	const { data, error } = await supabase.auth.signInWithPassword({
		email: email.value,
		password: password.value,
	});
	if (error) {
		authError.value = error.message;
	} else {
		session.value = data.session;
		const t = Date.now();
		window.localStorage.setItem(SIGNED_IN_AT_KEY, String(t));
		signedInAt.value = t;
		await loadSubject();
	}
	password.value = '';
	authBusy.value = false;
}

async function signOut() {
	await supabase.auth.signOut();
	session.value = null;
	window.localStorage.removeItem(SIGNED_IN_AT_KEY);
	signedInAt.value = null;
	clearSubject();
	clearAll();
}

// ── Who is being reviewed ───────────────────────────────────────────
// Read with the reviewer's own session via the talent_profile_reviewer_read
// RLS policy (is_named_reviewer()). Not the Directus API and not service_role,
// so this read is attributable like every other action in this panel.
const subject = reactive<{
	stageName: string;
	fullName: string;
	profilePhoto: string;
	coverPhoto: string;
	trailerVideo: string;
	liveVideo: string;
	performancePhotos: string[];
}>({
	stageName: '',
	fullName: '',
	profilePhoto: '',
	coverPhoto: '',
	trailerVideo: '',
	liveVideo: '',
	performancePhotos: [],
});
const photos = computed(() => [
	{ label: 'Profile picture', url: subject.profilePhoto },
	{ label: 'Cover picture', url: subject.coverPhoto },
	...subject.performancePhotos.map((url, i) => ({ label: `Performance photo ${i + 1}`, url })),
]);
// The performer typed these, so only http(s) becomes something to click.
const videos = computed(() =>
	[
		{ label: 'Trailer video', url: subject.trailerVideo.trim() },
		{ label: 'Live performance video', url: subject.liveVideo.trim() },
	].map((v) => ({ ...v, safe: /^https?:\/\//i.test(v.url) }))
);
const mediaError = ref('');
const subjectLoaded = ref(false);
const subjectError = ref('');

// Through reviewer_nic_check(), which answers named reviewers only. Reading
// talent_identity directly would need a policy that also exposes the NIC hash.
const nicCheck = ref<{ dateOfBirth: string; matches: boolean; blocked: number } | null>(null);
const nicCheckError = ref('');

// Formatted from the parts: new Date('1994-01-01') is UTC midnight, which is the
// day before in any browser west of Greenwich.
function longDate(iso: string | null): string {
	if (!iso) return '';
	const [y, m, d] = iso.split('-').map(Number);
	return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Rejected before for a serious reason, on a profile that has since been erased.
const prior = ref<{ on: string; reason: string } | null>(null);
const priorError = ref('');
const PRIOR_REASONS: Record<string, string> = {
	identity_mismatch: "the details didn't match the NIC.",
	duplicate_account: 'it was a duplicate account.',
	unsuitable_content: 'the content was unsuitable.',
};

function clearSubject() {
	nicCheck.value = null;
	nicCheckError.value = '';
	prior.value = null;
	priorError.value = '';
	subject.stageName = '';
	subject.fullName = '';
	subject.profilePhoto = '';
	subject.coverPhoto = '';
	subject.trailerVideo = '';
	subject.liveVideo = '';
	subject.performancePhotos = [];
	mediaError.value = '';
	subjectLoaded.value = false;
	subjectError.value = '';
}

async function loadSubject() {
	const talentId = values.value.talent_id;
	if (!session.value) return;
	if (!talentId) {
		subjectError.value = 'This record has no talent_id.';
		subjectLoaded.value = false;
		return;
	}

	subjectLoaded.value = false;
	subjectError.value = '';
	nicCheck.value = null;
	nicCheckError.value = '';
	prior.value = null;
	priorError.value = '';

	const [{ data, error }, media, check, earlier] = await Promise.all([
		supabase
			.from('profiles_talent')
			.select(
				'stage_name, full_name, profile_photo_url, cover_photo_url, url_trailer_video, url_live_performance_video'
			)
			.eq('id', talentId)
			.maybeSingle(),
		// Approved rows only. On a live profile, a photo still awaiting review
		// belongs to the Profile Edit Review panel.
		supabase
			.from('talent_media')
			.select('cloudinary_secure_url, sort_order')
			.eq('talent_id', talentId)
			.not('approved_at', 'is', null)
			.order('sort_order'),
		supabase.rpc('reviewer_nic_check', { p_talent_id: talentId }).maybeSingle(),
		supabase.rpc('reviewer_prior_rejection', { p_talent_id: talentId }).maybeSingle(),
	]);

	// The reviewer may have moved to another record while this was loading.
	if (values.value.talent_id !== talentId) return;

	if (error) {
		subjectError.value = error.message;
		return;
	}
	if (!data) {
		subjectError.value = 'No performer profile matches this record.';
		return;
	}

	subject.stageName = data.stage_name ?? '';
	subject.fullName = data.full_name ?? '';
	subject.profilePhoto = data.profile_photo_url ?? '';
	subject.coverPhoto = data.cover_photo_url ?? '';
	subject.trailerVideo = data.url_trailer_video ?? '';
	subject.liveVideo = data.url_live_performance_video ?? '';
	subject.performancePhotos = (media.data ?? [])
		.map((m) => m.cloudinary_secure_url)
		.filter((url): url is string => Boolean(url));
	mediaError.value = media.error?.message ?? '';
	const row = check.data as { date_of_birth: string | null; matches_nic: boolean; blocked_attempts: number } | null;
	if (check.error || !row) {
		nicCheckError.value = check.error?.message ?? 'No result came back.';
	} else {
		nicCheck.value = {
			dateOfBirth: longDate(row.date_of_birth),
			matches: row.matches_nic,
			blocked: row.blocked_attempts,
		};
	}
	const before = earlier.data as { rejected_on: string; reason: string } | null;
	priorError.value = earlier.error?.message ?? '';
	prior.value = before
		? { on: longDate(before.rejected_on), reason: PRIOR_REASONS[before.reason] ?? before.reason }
		: null;
	subjectLoaded.value = true;
}

// Directus keeps this component mounted when moving between records, so the
// name must follow talent_id rather than only loading once on mount.
watch(
	() => values.value.talent_id,
	() => {
		clearSubject();
		if (session.value) loadSubject();
	}
);

// ── Documents ───────────────────────────────────────────────────────
type Side = 'front' | 'back';

const state = reactive<Record<Side, { url: string; expiresAt: number; isPdf: boolean; busy: boolean; error: string }>>({
	front: { url: '', expiresAt: 0, isPdf: false, busy: false, error: '' },
	back: { url: '', expiresAt: 0, isPdf: false, busy: false, error: '' },
});

const now = ref(Date.now());
let ticker: number | undefined;

const docs = computed(() =>
	(['front', 'back'] as Side[]).map((side) => {
		const s = state[side];
		const remaining = s.expiresAt ? Math.max(0, Math.ceil((s.expiresAt - now.value) / 1000)) : 0;
		return {
			side,
			label: side === 'front' ? 'NIC — front' : 'NIC — back',
			objectKey: values.value[`nic_${side}_public_id`],
			url: s.url,
			isPdf: s.isPdf,
			busy: s.busy,
			error: s.error,
			remaining,
		};
	})
);

async function load(side: Side) {
	const s = state[side];
	const objectKey = values.value[`nic_${side}_public_id`];
	if (!objectKey || !session.value) return;
	if (await expireIfStale()) return;

	s.busy = true;
	s.error = '';

	try {
		// Raw fetch rather than functions.invoke(): invoke does not reliably
		// surface a 4xx JSON body as an error, which has bitten this codebase
		// before with submit-nic's 409.
		const res = await fetch(`${SUPABASE_URL}/functions/v1/r2-deliver`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				apikey: SUPABASE_ANON_KEY,
				Authorization: `Bearer ${session.value.access_token}`,
			},
			body: JSON.stringify({
				asset_type: side === 'front' ? 'kyc_front' : 'kyc_back',
				object_key: objectKey,
			}),
		});

		const body = await res.json().catch(() => ({}));

		if (!res.ok) {
			s.error =
				res.status === 403
					? 'Forbidden — this Supabase account does not have the admin role.'
					: res.status === 404
						? 'No record references this object key.'
						: body?.error || `Request failed (${res.status}).`;
			return;
		}

		s.url = body.url;
		s.isPdf = String(objectKey).toLowerCase().endsWith('.pdf');
		s.expiresAt = Date.now() + (body.expires_in ?? 120) * 1000;
		seenAt[side] = Date.now();
	} catch (err: any) {
		s.error = err?.message || 'Network error.';
	} finally {
		s.busy = false;
	}
}

// ── Decision ────────────────────────────────────────────────────────
// review_talent() re-checks everything server-side; this mirrors the
// 30-minute document rule only so the reviewer gets immediate feedback
// instead of a refusal after clicking.
const seenAt = reactive<Record<Side, number>>({ front: 0, back: 0 });
const SEEN_WINDOW_MS = 30 * 60 * 1000;

const bothSeenRecently = computed(() =>
	seenAt.front > 0 &&
	seenAt.back > 0 &&
	now.value - seenAt.front < SEEN_WINDOW_MS &&
	now.value - seenAt.back < SEEN_WINDOW_MS
);

// The reviewer picks a value; the talent reads the sentence. Keep these in
// step with the SENTENCES map in the send-email Edge Function.
const REASONS = [
	{ value: 'documents_unclear', label: 'Documents unclear',
	  sentence: `We couldn't read your NIC images clearly enough to verify them…` },
	{ value: 'identity_mismatch', label: 'Identity mismatch',
	  sentence: `The details on your profile don't match the NIC you uploaded…` },
	{ value: 'incomplete_profile', label: 'Needs more detail',
	  sentence: `We need a bit more detail on your profile before we can list you.` },
	{ value: 'unsuitable_content', label: 'Unsuitable content',
	  sentence: `Some of the photos, videos or text on your profile don't meet our listing guidelines…` },
	{ value: 'duplicate_account', label: 'Duplicate account',
	  sentence: `It looks like you already have a profile with us. We don't list the same performer twice.` },
	{ value: 'other', label: 'Other', sentence: '' },
];

const rejecting = ref(false);
const reason = ref('');
const note = ref('');
const busy = ref(false);
const error = ref('');
const result = ref<{ ok: boolean; message: string } | null>(null);

const noteRequired = computed(() => reason.value === 'other' || reason.value === 'incomplete_profile');

async function submit(decision: 'approve' | 'reject') {
	const talentId = values.value.talent_id;
	if (!talentId || !session.value) {
		error.value = 'No talent_id on this record.';
		return;
	}
	if (await expireIfStale()) return;

	busy.value = true;
	error.value = '';

	try {
		const res = await fetch(`${SUPABASE_URL}/functions/v1/review-talent`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				apikey: SUPABASE_ANON_KEY,
				Authorization: `Bearer ${session.value.access_token}`,
			},
			body: JSON.stringify({
				talent_id: talentId,
				decision,
				reason: decision === 'reject' ? reason.value : undefined,
				note: note.value.trim() || undefined,
			}),
		});

		const body = await res.json().catch(() => ({}));

		if (!res.ok) {
			// These messages are written to be read — the document check and the
			// completeness gate both say exactly what is wrong.
			error.value = body?.error || `Request failed (${res.status}).`;
			return;
		}

		const emailed = body.notified
			? 'The talent has been emailed.'
			: 'WARNING: the email was not sent.';

		// Under 2-of-3 the first approval records a signature WITHOUT publishing.
		// review-talent returns now_live / approvals_now / approvals_required for
		// exactly this reason; saying "Approved" on the first click would be false
		// and the talent gets no email at that point either.
		result.value = {
			ok: true,
			message:
				decision === 'reject'
					? `Rejected. ${emailed}`
					: body.now_live
						? `Approved and now live. ${emailed}`
						: `Your signature is recorded (${body.approvals_now ?? 1} of ${body.approvals_required ?? 2}). `
							+ `The profile is NOT live yet and the talent has NOT been emailed — a second reviewer must approve it.`,
		};
	} catch (err: any) {
		error.value = err?.message || 'Network error.';
	} finally {
		busy.value = false;
	}
}

function clearAll() {
	(['front', 'back'] as Side[]).forEach((side) => {
		state[side].url = '';
		state[side].expiresAt = 0;
		state[side].error = '';
	});
}

onMounted(async () => {
	// Session only. Documents are never fetched on mount — an access is
	// logged per view, so scrolling past this field must not create one.
	const { data } = await supabase.auth.getSession();
	session.value = data.session;
	signedInAt.value = readSignedInAt();

	// Kills any session left open from an earlier sitting, including every
	// session that existed before this build (no timestamp = stale).
	if (!(await expireIfStale()) && session.value) {
		await loadSubject();
	}

	ticker = window.setInterval(() => {
		now.value = Date.now();
		void expireIfStale();
		(['front', 'back'] as Side[]).forEach((side) => {
			if (state[side].expiresAt && state[side].expiresAt <= now.value) {
				state[side].url = '';
				state[side].expiresAt = 0;
			}
		});
	}, 1000);
});

onBeforeUnmount(() => {
	if (ticker) clearInterval(ticker);
	clearAll();
});
</script>

<style scoped>
.signin { display: flex; gap: 8px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
.subject { margin-bottom: 8px; }
.subject-lines { display: flex; flex-direction: column; gap: 2px; }
.subject-label { color: var(--theme--foreground-subdued); font-size: 13px; }
.subject-stage { font-size: 20px; line-height: 1.2; }
.subject-full { font-size: 14px; }
.acting { margin-bottom: 12px; }
.acting-row { display: flex; gap: 12px; align-items: center; justify-content: space-between; width: 100%; flex-wrap: wrap; }
.photos { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 12px; }
.photo { flex: 1 1 240px; display: flex; flex-direction: column; gap: 8px; }
.photo img { width: 100%; height: 200px; object-fit: contain; background: var(--theme--background-subdued); border-radius: var(--theme--border-radius); }
.videos { display: flex; flex-direction: column; gap: 12px; margin-bottom: 12px; }
.video { display: flex; flex-direction: column; gap: 4px; }
.video a { color: var(--theme--primary); text-decoration: underline; overflow-wrap: anywhere; }
.docs { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 12px; }
.doc { flex: 1 1 320px; border: var(--theme--border-width) solid var(--theme--border-color-subdued); border-radius: var(--theme--border-radius); padding: 12px; }
.doc-head { display: flex; justify-content: space-between; margin-bottom: 8px; }
.ttl { color: var(--theme--warning); font-family: var(--theme--fonts--monospace--font-family); }
.viewer { width: 100%; height: 420px; margin-top: 8px; border: none; background: var(--theme--background-subdued); object-fit: contain; }
.footnote { margin-top: 12px; color: var(--theme--foreground-subdued); font-size: 13px; }
.decision { margin-top: 20px; padding-top: 16px; border-top: var(--theme--border-width) solid var(--theme--border-color-subdued); }
.decision h3 { margin: 0 0 12px; font-size: 16px; }
.actions { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.reject-form { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
.reason label { display: flex; gap: 8px; align-items: center; cursor: pointer; }
.sentence { margin: 2px 0 0 24px; color: var(--theme--foreground-subdued); font-size: 13px; }
.hint { margin: 0; color: var(--theme--foreground-subdued); font-size: 13px; }
</style>
