import { defineInterface } from '@directus/extensions-sdk';
import InterfaceComponent from './interface.vue';

export default defineInterface({
	id: 'en4-edit-review',
	name: 'Profile Edit Review',
	icon: 'rate_review',
	description: 'Shows a pending profile edit and records a 2-of-3 decision on it.',
	component: InterfaceComponent,
	options: null,
	// 'text' is the one that matters — every En4tainment column is Postgres
	// text, which Directus types as `text`, not `string`. Omitting it makes
	// this interface invisible in the picker with no error anywhere.
	// Same lesson as kyc-document-review; CI asserts it.
	types: ['string', 'text'],
	group: 'standard',
});
