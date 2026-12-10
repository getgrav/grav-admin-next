import { i18n } from '$lib/stores/i18n.svelte';
import {
	Type,
	TextAlignStart,
	FileText,
	Mail,
	Globe,
	Phone,
	Hash,
	ToggleRight,
	SquareChevronDown,
	CircleDot,
	Calendar,
	CalendarClock,
	Palette,
	Tags,
	Link2,
	Paperclip,
	Lock,
} from 'lucide-svelte';

/** The icon a field type shows in the builder. */
export function typeIcon(type: string): typeof Type {
	switch (type) {
		case 'text': return Type;
		case 'textarea': return TextAlignStart;
		case 'markdown': return FileText;
		case 'email': return Mail;
		case 'url': return Globe;
		case 'tel': return Phone;
		case 'number': return Hash;
		case 'toggle': return ToggleRight;
		case 'select': return SquareChevronDown;
		case 'radio': return CircleDot;
		case 'date': return Calendar;
		case 'datetime': return CalendarClock;
		case 'color': return Palette;
		case 'selectize': return Tags;
		case 'relation': return Link2;
		case 'file': return Paperclip;
		default: return Lock;
	}
}

/** A field type's name as people say it; an unknown type shows as written. */
export function typeLabel(type: string): string {
	switch (type) {
		case 'text': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TEXT');
		case 'textarea': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TEXTAREA');
		case 'markdown': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.MARKDOWN');
		case 'email': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.EMAIL');
		case 'url': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.URL');
		case 'tel': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TEL');
		case 'number': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.NUMBER');
		case 'toggle': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TOGGLE');
		case 'select': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.SELECT');
		case 'radio': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.RADIO');
		case 'date': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.DATE');
		case 'datetime': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.DATETIME');
		case 'color': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.COLOR');
		case 'selectize': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.SELECTIZE');
		case 'relation': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.RELATION');
		case 'file': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.FILE');
		default: return type || '?';
	}
}

/** One line on what a field type holds, for the type chooser. */
export function typeHelp(type: string): string {
	switch (type) {
		case 'text': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TEXT_HELP');
		case 'textarea': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TEXTAREA_HELP');
		case 'markdown': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.MARKDOWN_HELP');
		case 'email': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.EMAIL_HELP');
		case 'url': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.URL_HELP');
		case 'tel': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TEL_HELP');
		case 'number': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.NUMBER_HELP');
		case 'toggle': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.TOGGLE_HELP');
		case 'select': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.SELECT_HELP');
		case 'radio': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.RADIO_HELP');
		case 'date': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.DATE_HELP');
		case 'datetime': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.DATETIME_HELP');
		case 'color': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.COLOR_HELP');
		case 'selectize': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.SELECTIZE_HELP');
		case 'relation': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.RELATION_HELP');
		case 'file': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPES.FILE_HELP');
		default: return '';
	}
}

/** Why the builder won't edit a blueprint, by refusal code. */
export function reasonText(reason: string | null | undefined): string {
	switch (reason) {
		case 'builtin': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REASON.BUILTIN');
		case 'not_user_blueprint': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REASON.NOT_USER_BLUEPRINT');
		case 'full_form': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REASON.FULL_FORM');
		case 'layout': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REASON.LAYOUT');
		case 'unreadable': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REASON.UNREADABLE');
		default: return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REASON.OTHER');
	}
}

/** A storage's name as people say it. */
export function storageLabel(storage: string | null | undefined): string {
	switch (storage) {
		case 'files': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE_FILES');
		case 'database': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE_DATABASE');
		default: return storage ?? '';
	}
}
