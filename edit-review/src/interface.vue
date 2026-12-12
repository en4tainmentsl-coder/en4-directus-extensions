<template>
	<div class="edit-review">
		<!-- ── Signed out ─────────────────────────────────────── -->
		<template v-if="!session">
			<v-notice type="info">
				Sign in with your own Supabase account to review this edit. This is
				separate from your Directus login, because the approval is signed
				against you personally — two different reviewers must approve before
				anything goes live.
			</v-notice>
			<div class="signin">
				<v-input v-model="email" placeholder="Reviewer email" autocomplete="username" />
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
			<div class="who">
				<v-icon name="verified_user" small />
				<span>{{ session.user.email }}</span>
				<v-button x-small secondary @click="signOut">Sign out</v-button>
			</div>

			<v-notice v-if="editStatus === 'rejected'" type="warning">
				This edit was <strong>rejected</strong> and cannot be decided again. The
				talent withdraws it and submits a new one.
			</v-notice>

			<v-notice v-else type="info">
				Submitted <strong>{{ submittedAt }}</strong>. The approved profile stays
				public until two reviewers approve this.
			</v-notice>

			<v-notice v-if="loadError" type="danger">{{ loadError }}</v-notice>

			<!-- ── What changed ───────────────────────────────── -->
			<div class="block">
				<h3>Changed fields</h3>

				<v-notice v-if="loading" type="info">Loading the current profile…</v-notice>

				<v-notice v-else-if="rows.length === 0" type="info">
					No field changes. This edit carries images only — see below.
				</v-notice>

				<table v-else class="diff">
					<thead>
						<tr><th>Field</th><th>Currently public</th><th>Proposed</th></tr>
					</thead>
					<tbody>
						<tr v-for="row in rows" :key="row.key">
							<td class="label">{{ row.label }}</td>
							<td class="before">
								<img v-if="row.isPhoto && row.before" :src="row.before" class="thumb" alt="" />
								<span v-else-if="row.before" class="val">{{ row.before }}</span>
								<span v-else class="empty">—</span>
							</td>
							<td class="after">
								<img v-if="row.isPhoto && row.after" :src="row.after" class="thumb" alt="" />
								<span v-else-if="row.after" class="val">{{ row.after }}</span>
								<span v-else class="empty">—</span>
							</td>
						</tr>
					</tbody>
				</table>
			</div>

			<!-- ── Images awaiting review ─────────────────────── -->
			<div class="block">
				<h3>Images awaiting review</h3>

				<v-notice v-if="!loading && pendingMedia.length === 0" type="info">
					None. This edit changes fields only.
				</v-notice>

				<div v-else class="shots">
					<div v-for="m in pendingMedia" :key="m.id" class="shot">
						<img :src="m.cloudinary_secure_url" alt="" />
						<span class="caption">{{ slotLabel(m) }}</span>
					</div>
				</div>
			</div>

			<!-- ── Decision ───────────────────────────────────── -->
			<div class="decision">
				<h3>Decision</h3>

				<v-notice v-if="result" :type="result.ok ? 'success' : 'danger'">
					{{ result.message }}
					<template v-if="result.ok">
						<br />This panel still shows the old state — refresh the page.
					</template>
				</v-notice>

				<template v-else-if="editStatus !== 'rejected'">
					<v-notice type="info">
						The talent is <strong>not</strong> emailed about this decision — they
						see the outcome in En410. Approving or rejecting an edit never
						re-checks identity documents, by design: the identity fields cannot
						be changed by an edit at all.
					</v-notice>

					<div v-if="!rejecting" class="actions">
						<v-button :loading="busy" @click="submit('approve')">Approve</v-button>
						<v-button secondary :disabled="busy" @click="rejecting = true">Reject…</v-button>
					</div>

					<div v-else class="reject-form">
						<p class="hint">
							Only reasons that make sense for an edit are offered. Identity
							reasons are absent because an edit cannot touch identity.
						</p>

						<div v-for="r in REASONS" :key="r.value" class="reason">
							<label>
								<input type="radio" name="edit-reason" :value="r.value" v-model="reason" />
								<strong>{{ r.label }}</strong>
							</label>
							<p class="sentence">{{ r.hint }}</p>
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
		</template>
	</div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from 'vue';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';

defineProps<{ value?: string | null }>();

// This panel never writes its own field. It renders its own inputs (email,
// password, rejection radios), whose native DOM events bubble to the root
// div. Without these two lines Vue binds Directus's field listeners to that
// root as native listeners, Directus reads a bubbled Event as the new value,
// and the next Save writes `{"isTrusted":true,...}` into the field. That
// happened to talent_identity 3d387c5b on 2026-09-26 via the KYC panel and
// broke r2-deliver for that talent. Do not remove.
defineOptions({ inheritAttrs: false });
defineEmits<{ input: [value: string | null] }>();

// Sibling field values. Since Directus 10.12 the injected ref must be
// re-wrapped in a computed inside setup(), or it reads as an empty object.
const valuesRef = inject<any>('values', ref({}));
const values = computed<Record<string, any>>(() => valuesRef.value ?? {});

const talentId = computed<string | null>(() => values.value.talent_id ?? null);
const editStatus = computed<string>(() => values.value.status ?? 'pending');
const submittedAt = computed(() => {
	const raw = values.value.submitted_at;
	return raw ? new Date(raw).toLocaleString() : 'unknown';
});

// ── Auth ────────────────────────────────────────────────────────────
const session = ref<Session | null>(null);
const email = ref('');
const password = ref('');
const authError = ref('');
const authBusy = ref(false);

async function signIn() {
	authBusy.value = true;
	authError.value = '';
	const { data, error } = await supabase.auth.signInWithPassword({
		email: email.value,
		password: password.value,
	});
	if (error) authError.value = error.message;
	else session.value = data.session;
	password.value = '';
	authBusy.value = false;
}

async function signOut() {
	await supabase.auth.signOut();
	session.value = null;
	live.value = null;
	pendingMedia.value = [];
}

// ── Context: the live profile and the images awaiting review ────────
// Readable because the caller is a named reviewer (migration
// 20261212090000). Before that, a pending image was invisible to the only
// person whose job is to look at it.
const live = ref<Record<string, any> | null>(null);
const pendingMedia = ref<any[]>([]);
const genreNames = ref<Record<string, string>>({});
const loading = ref(false);
const loadError = ref('');

async function loadContext() {
	if (!talentId.value || !session.value) return;
	loading.value = true;
	loadError.value = '';
	try {
		const [profileRes, mediaRes, genreRes] = await Promise.all([
			supabase.from('profiles_talent').select('*').eq('id', talentId.value).maybeSingle(),
			supabase
				.from('talent_media')
				.select('id, cloudinary_secure_url, sort_order, media_type')
				.eq('talent_id', talentId.value)
				.is('approved_at', null)
				.order('sort_order'),
			supabase.from('genres').select('id, genre_name'),
		]);

		if (profileRes.error) throw new Error(profileRes.error.message);
		if (mediaRes.error) throw new Error(mediaRes.error.message);

		live.value = profileRes.data ?? null;
		pendingMedia.value = mediaRes.data ?? [];

		const map: Record<string, string> = {};
		for (const g of genreRes.data ?? []) map[g.id] = g.genre_name;
		genreNames.value = map;

		if (!profileRes.data) {
			loadError.value =
				'The profile behind this edit could not be read. Your account may not be a named reviewer.';
		}
	} catch (err: any) {
		loadError.value = err?.message || 'Could not load the profile.';
	} finally {
		loading.value = false;
	}
}

// ── The diff ────────────────────────────────────────────────────────
const LABELS: Record<string, string> = {
	stage_name: 'Stage name',
	bio: 'Bio',
	short_bio: 'Short bio',
	languages: 'Languages',
	type_of_performer: 'Performance type',
	type_of_ensemble: 'Ensemble type',
	url_trailer_video: 'Trailer video',
	url_live_performance_video: 'Live performance video',
	profile_photo_url: 'Profile picture',
	cover_photo_url: 'Cover picture',
	primary_genre_id: 'Primary genre',
	secondary_genre_id: 'Second genre',
	tertiary_genre_id: 'Third genre',
	base_town_id: 'Base town (id)',
	primary_location: 'Primary location',
	optional_location_1: 'Other location 1',
	optional_location_2: 'Other location 2',
	optional_location_3: 'Other location 3',
	optional_location_4: 'Other location 4',
};

// Each photo occupies two columns; the url carries the picture and the
// public_id is bookkeeping. Showing both would put an unreadable Cloudinary
// id next to every image.
const HIDDEN = new Set(['profile_photo_public_id', 'cover_photo_public_id']);

function display(key: string, raw: unknown): string {
	if (raw === null || raw === undefined || raw === '') return '';
	if (key.endsWith('_genre_id')) return genreNames.value[String(raw)] ?? String(raw);
	return String(raw);
}

const rows = computed(() => {
	const proposed = values.value.proposed;
	if (!proposed || typeof proposed !== 'object') return [];
	return Object.keys(proposed)
		.filter((k) => !HIDDEN.has(k))
		.sort()
		.map((key) => ({
			key,
			label: LABELS[key] ?? key,
			before: display(key, live.value?.[key]),
			after: display(key, (proposed as Record<string, unknown>)[key]),
			isPhoto: key === 'profile_photo_url' || key === 'cover_photo_url',
		}));
});

// A feature photo awaiting review sits at 100 + its slot, so the live one
// keeps its place (migration 20261212053000).
function slotLabel(m: { sort_order: number; media_type: string }): string {
	if (m.media_type !== 'profile_photo') return 'Gallery image';
	return m.sort_order >= 100
		? `Feature photo ${m.sort_order - 100 + 1} (replacement)`
		: `Feature photo ${m.sort_order + 1}`;
}

// ── Decision ────────────────────────────────────────────────────────
// Only the reasons that mean something for an edit. documents_unclear and
// identity_mismatch are deliberately absent: an edit cannot touch the
// identity fields, so neither could ever be the real reason. The Edge
// Function still accepts the full enum — this is a UX choice and it belongs
// here, not in a server-side refusal.
const REASONS = [
	{ value: 'unsuitable_content', label: 'Unsuitable content',
	  hint: 'The new text, photo or link does not meet the listing guidelines.' },
	{ value: 'incomplete_profile', label: 'Needs more detail',
	  hint: 'The change leaves something unclear or unusable. Say what in the note.' },
	{ value: 'other', label: 'Other',
	  hint: 'The note is the whole message.' },
];

const rejecting = ref(false);
const reason = ref('');
const note = ref('');
const busy = ref(false);
const error = ref('');
const result = ref<{ ok: boolean; message: string } | null>(null);

const noteRequired = computed(() => reason.value === 'other' || reason.value === 'incomplete_profile');

async function submit(decision: 'approve' | 'reject') {
	if (!talentId.value || !session.value) {
		error.value = 'No talent_id on this record.';
		return;
	}

	busy.value = true;
	error.value = '';

	try {
		// Raw fetch rather than functions.invoke(): invoke does not reliably
		// surface a 4xx JSON body as an error, which has bitten this codebase
		// before with submit-nic's 409 and with process-upload's 409.
		const res = await fetch(`${SUPABASE_URL}/functions/v1/review-talent-edit`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				apikey: SUPABASE_ANON_KEY,
				Authorization: `Bearer ${session.value.access_token}`,
			},
			body: JSON.stringify({
				talent_id: talentId.value,
				decision,
				reason: decision === 'reject' ? reason.value : undefined,
				note: note.value.trim() || undefined,
			}),
		});

		const body = await res.json().catch(() => ({}));

		if (!res.ok) {
			// record_talent_edit_review's messages are written for a reviewer to
			// read and are passed through unchanged by the Edge Function.
			error.value = body?.error || `Request failed (${res.status}).`;
			return;
		}

		if (decision === 'reject') {
			result.value = { ok: true, message: 'Rejected. The talent can withdraw it and submit a new one.' };
			return;
		}

		const now = Number(body.approvals_now ?? 0);
		const need = Number(body.approvals_required ?? 2);
		const leaked = Number(body.superseded_assets ?? 0) - Number(body.superseded_cleaned ?? 0);

		result.value = {
			ok: true,
			message: body.applied
				? `Approved and applied. The profile is updated and the images are live.` +
				  (leaked > 0
						? ` WARNING: ${leaked} replaced image(s) could not be removed from Cloudinary — see the function logs.`
						: '')
				: `Recorded — ${now} of ${need}. A second reviewer must approve before anything changes.`,
		};
	} catch (err: any) {
		error.value = err?.message || 'Network error.';
	} finally {
		busy.value = false;
	}
}

onMounted(async () => {
	const { data } = await supabase.auth.getSession();
	session.value = data.session;
	await loadContext();
});

// Directus fills the sibling values after mount, so talent_id is often null
// on the first pass. Nothing here is audit-logged, unlike the KYC panel, so
// loading automatically is safe.
watch([talentId, session], () => { void loadContext(); });
</script>

<style scoped>
.signin { display: flex; gap: 8px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
.who { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; }
.block { margin-top: 20px; }
.block h3 { margin: 0 0 8px; font-size: 16px; }
.diff { width: 100%; border-collapse: collapse; font-size: 14px; }
.diff th { text-align: left; padding: 6px 8px; color: var(--theme--foreground-subdued); font-weight: 600; border-bottom: var(--theme--border-width) solid var(--theme--border-color-subdued); }
.diff td { padding: 8px; vertical-align: top; border-bottom: var(--theme--border-width) solid var(--theme--border-color-subdued); }
.diff .label { width: 22%; color: var(--theme--foreground-subdued); }
.diff .before { width: 39%; }
.diff .after { width: 39%; background: var(--theme--background-subdued); }
.val { white-space: pre-wrap; word-break: break-word; }
.empty { color: var(--theme--foreground-subdued); }
.thumb { max-width: 180px; max-height: 120px; object-fit: contain; display: block; }
.shots { display: flex; gap: 12px; flex-wrap: wrap; }
.shot { border: var(--theme--border-width) solid var(--theme--border-color-subdued); border-radius: var(--theme--border-radius); padding: 8px; }
.shot img { max-width: 220px; max-height: 160px; object-fit: contain; display: block; }
.caption { display: block; margin-top: 6px; font-size: 13px; color: var(--theme--foreground-subdued); }
.decision { margin-top: 20px; padding-top: 16px; border-top: var(--theme--border-width) solid var(--theme--border-color-subdued); }
.decision h3 { margin: 0 0 12px; font-size: 16px; }
.actions { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.reject-form { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
.reason label { display: flex; gap: 8px; align-items: center; cursor: pointer; }
.sentence { margin: 2px 0 0 24px; color: var(--theme--foreground-subdued); font-size: 13px; }
.hint { margin: 0; color: var(--theme--foreground-subdued); font-size: 13px; }
</style>