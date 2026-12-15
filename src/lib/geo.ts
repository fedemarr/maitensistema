/**
 * Provincia / localidad compartidas por Seguimiento, Clientes y Proveedores
 * (adenda v1.13 D-99). CABA → barrios; Buenos Aires → partidos; el resto, por
 * ahora solo la provincia (la localidad queda como texto libre). Fuente: georef
 * de datos.gob.ar; si hace falta el detalle de otras provincias se carga de ahí.
 */
export { PROVINCIAS } from "@/features/clientes/schema";

export const BARRIOS_CABA = [
  "Agronomía", "Almagro", "Balvanera", "Barracas", "Belgrano", "Boedo", "Caballito",
  "Chacarita", "Coghlan", "Colegiales", "Constitución", "Flores", "Floresta", "La Boca",
  "La Paternal", "Liniers", "Mataderos", "Monte Castro", "Monserrat", "Nueva Pompeya",
  "Núñez", "Palermo", "Parque Avellaneda", "Parque Chacabuco", "Parque Chas",
  "Parque Patricios", "Puerto Madero", "Recoleta", "Retiro", "Saavedra", "San Cristóbal",
  "San Nicolás", "San Telmo", "Vélez Sarsfield", "Versalles", "Villa Crespo",
  "Villa del Parque", "Villa Devoto", "Villa General Mitre", "Villa Lugano", "Villa Luro",
  "Villa Ortúzar", "Villa Pueyrredón", "Villa Real", "Villa Riachuelo", "Villa Santa Rita",
  "Villa Soldati", "Villa Urquiza",
];

export const PARTIDOS_BUENOS_AIRES = [
  "Adolfo Alsina", "Adolfo Gonzales Chaves", "Alberti", "Almirante Brown", "Arrecifes",
  "Avellaneda", "Ayacucho", "Azul", "Bahía Blanca", "Balcarce", "Baradero", "Benito Juárez",
  "Berazategui", "Berisso", "Bolívar", "Bragado", "Brandsen", "Campana", "Cañuelas",
  "Capitán Sarmiento", "Carlos Casares", "Carlos Tejedor", "Carmen de Areco", "Castelli",
  "Chacabuco", "Chascomús", "Chivilcoy", "Colón", "Coronel de Marina Leonardo Rosales",
  "Coronel Dorrego", "Coronel Pringles", "Coronel Suárez", "Daireaux", "Dolores",
  "Ensenada", "Escobar", "Esteban Echeverría", "Exaltación de la Cruz", "Ezeiza",
  "Florencio Varela", "Florentino Ameghino", "General Alvarado", "General Alvear",
  "General Arenales", "General Belgrano", "General Guido", "General Juan Madariaga",
  "General La Madrid", "General Las Heras", "General Lavalle", "General Paz",
  "General Pinto", "General Pueyrredón (Mar del Plata)", "General Rodríguez",
  "General San Martín", "General Viamonte", "General Villegas", "Guaminí", "Hipólito Yrigoyen",
  "Hurlingham", "Ituzaingó", "José C. Paz", "Junín", "La Costa", "La Matanza", "La Plata",
  "Lanús", "Laprida", "Las Flores", "Leandro N. Alem", "Lezama", "Lincoln", "Lobería",
  "Lobos", "Lomas de Zamora", "Luján", "Magdalena", "Maipú", "Malvinas Argentinas",
  "Mar Chiquita", "Marcos Paz", "Mercedes", "Merlo", "Monte", "Monte Hermoso", "Moreno",
  "Morón", "Navarro", "Necochea", "Nueve de Julio", "Olavarría", "Patagones", "Pehuajó",
  "Pellegrini", "Pergamino", "Pila", "Pilar", "Pinamar", "Presidente Perón", "Puan",
  "Punta Indio", "Quilmes", "Ramallo", "Rauch", "Rivadavia", "Rojas", "Roque Pérez",
  "Saavedra", "Saladillo", "Salliqueló", "Salto", "San Andrés de Giles",
  "San Antonio de Areco", "San Cayetano", "San Fernando", "San Isidro", "San Miguel",
  "San Nicolás", "San Pedro", "San Vicente", "Suipacha", "Tandil", "Tapalqué", "Tigre",
  "Tordillo", "Tornquist", "Trenque Lauquen", "Tres Arroyos", "Tres de Febrero",
  "Tres Lomas", "Veinticinco de Mayo", "Vicente López", "Villa Gesell", "Villarino", "Zárate",
];

/** Sugerencias de localidad para una provincia (vacío = texto libre). */
export function localidadesDe(provincia: string | null | undefined): string[] {
  if (provincia === "CABA") return BARRIOS_CABA;
  if (provincia === "Buenos Aires") return PARTIDOS_BUENOS_AIRES;
  return [];
}

/** "Palermo · CABA" / "Pilar · Buenos Aires" / "Córdoba". */
export function lugar(localidad: string | null | undefined, provincia: string | null | undefined) {
  return [localidad, provincia].filter(Boolean).join(" · ") || null;
}
