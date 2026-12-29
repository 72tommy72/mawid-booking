const ICONS = { stethoscope: 'medical_services', tooth: 'dentistry', scissors: 'content_cut', sparkles: 'auto_awesome', dumbbell: 'fitness_center', camera: 'photo_camera' };
/** The API's icon names → Material Symbols. */
export const categoryIcon = (name) => ICONS[name] ?? (/^[a-z_]+$/.test(name ?? '') ? name : 'category');
