import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_CATALOG_VERSION,
  getInstagramUrl,
  isCurrentCatalogSpot,
  isSpotVisibleToPublic,
  normalizeInstagram,
  normalizeStandardSpot,
  removePhotoFromSpot,
  sanitizeExternalUrl,
  sanitizeImageReference,
  setMainPhoto,
  validateCoordinates,
} from './spotSchema';

test('normalizeStandardSpot preserves null for unconfirmed optional fields without inventing defaults', () => {
  const spot = normalizeStandardSpot({
    id: 'parque-amantikir-real',
    name: 'Amantikir',
    category: 'parks',
    lat: -22.7798,
    lng: -45.6231,
  });

  assert.equal(spot.id, 'parque-amantikir-real');
  assert.equal(spot.name, 'Amantikir');
  assert.equal(spot.popularName, null);
  assert.equal(spot.categoryLabel, 'Parques e Jardins');
  assert.equal(spot.description, null);
  assert.equal(spot.shortSummary, null);
  assert.equal(spot.historyContext, null);
  assert.equal(spot.address, null);
  assert.equal(spot.neighborhood, null);
  assert.equal(spot.image, null);
  assert.deepEqual(spot.gallery, []);
  assert.deepEqual(spot.galleryMetadata, []);
  assert.equal(spot.hours, null);
  assert.equal(spot.openingDays, null);
  assert.equal(spot.entryFee, null);
  assert.equal(spot.freeEntryInfo, null);
  assert.equal(spot.parkingInfo, null);
  assert.equal(spot.averageVisitDuration, null);
  assert.equal(spot.website, null);
  assert.equal(spot.phone, null);
  assert.equal(spot.instagram, null);
  assert.equal(spot.touristTip, null);
  assert.equal(spot.accessibilityInfo, null);
  assert.equal(spot.visitorRecommendations, null);
  assert.equal(spot.importantNotes, null);
  assert.equal(spot.visitationStatus, null);
  assert.equal(spot.infoSource, null);
  assert.equal(spot.lastVerifiedAt, null);
  assert.equal(spot.rating, null);
  assert.equal(spot.publishStatus, 'draft');
  assert.equal(spot.catalogVersion, CURRENT_CATALOG_VERSION);

  const enriched = normalizeStandardSpot({
    id: 'horto-florestal',
    name: 'Parque Estadual de Campos do Jordão',
    popular_name: 'Horto Florestal',
    category: 'parks',
    lat: -22.6889,
    lng: -45.473,
    history_context: 'Criado em 1941 como reserva de proteção da Mata Atlântica.',
    neighborhood: 'Horto Florestal',
    free_entry_info: 'Isenção legal prevista para moradores e grupos previstos em norma.',
    parking_info: 'Estacionamento pago na entrada do parque.',
    average_visit_duration: '2h30 a 4h',
    visitor_recommendations: 'Use calçados fechados e agasalho leve.',
    important_notes: 'Não alimente animais silvestres.',
    publish_status: 'published',
  });
  assert.equal(enriched.popularName, 'Horto Florestal');
  assert.equal(enriched.neighborhood, 'Horto Florestal');
  assert.equal(enriched.averageVisitDuration, '2h30 a 4h');
  assert.equal(enriched.historyContext, 'Criado em 1941 como reserva de proteção da Mata Atlântica.');
  assert.equal(enriched.freeEntryInfo, 'Isenção legal prevista para moradores e grupos previstos em norma.');
  assert.equal(enriched.parkingInfo, 'Estacionamento pago na entrada do parque.');
  assert.equal(enriched.visitorRecommendations, 'Use calçados fechados e agasalho leve.');
  assert.equal(enriched.importantNotes, 'Não alimente animais silvestres.');
});

test('draft spots and legacy unversioned spots are never visible to public users', () => {
  assert.equal(
    isSpotVisibleToPublic({
      id: 'legacy-1',
      name: 'Legacy',
      publish_status: 'published',
      is_active: 1,
    }),
    false
  );

  assert.equal(
    isSpotVisibleToPublic({
      id: 'draft-1',
      name: 'Draft Spot',
      publish_status: 'draft',
      is_active: 1,
      catalog_version: 2,
    }),
    false
  );

  assert.equal(
    isSpotVisibleToPublic({
      id: 'pub-inactive',
      name: 'Paused Spot',
      publish_status: 'published',
      is_active: 0,
      catalog_version: 2,
    }),
    false
  );

  assert.equal(
    isSpotVisibleToPublic({
      id: 'pub-ok',
      name: 'Published Spot',
      publish_status: 'published',
      is_active: 1,
      catalog_version: 2,
    }),
    true
  );

  assert.equal(isCurrentCatalogSpot({ catalog_version: 1 }), false);
  assert.equal(isCurrentCatalogSpot({ catalog_version: 2 }), true);
});

test('validateCoordinates rejects NaN, out-of-range, and (0,0) and flags Campos do Jordão region', () => {
  assert.equal(validateCoordinates('', '').valid, false);
  assert.equal(validateCoordinates(0, 0).valid, false);
  assert.equal(validateCoordinates(-95, -45).valid, false);

  const campos = validateCoordinates('-22.7392', '-45.5914');
  assert.equal(campos.valid, true);
  assert.equal(campos.withinCamposRegion, true);
  assert.equal(campos.lat, -22.7392);
  assert.equal(campos.lng, -45.5914);

  const far = validateCoordinates(-23.5505, -46.6333);
  assert.equal(far.valid, true);
  assert.equal(far.withinCamposRegion, false);
});

test('sanitizeExternalUrl and normalizeInstagram block dangerous protocols and normalize valid inputs', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,hi'), null);
  assert.equal(sanitizeExternalUrl('amantikir.com.br'), 'https://amantikir.com.br/');
  assert.equal(sanitizeExternalUrl('https://www.camposdojordao.sp.gov.br'), 'https://www.camposdojordao.sp.gov.br/');

  assert.equal(normalizeInstagram('https://www.instagram.com/parqueamantikir/'), '@parqueamantikir');
  assert.equal(normalizeInstagram('parqueamantikir'), '@parqueamantikir');
  assert.equal(normalizeInstagram('javascript:alert(1)'), null);
  assert.equal(getInstagramUrl('@parqueamantikir'), 'https://instagram.com/parqueamantikir');
});

test('sanitizeImageReference rejects broken legacy Supabase URLs and accepts persistent real photo paths', () => {
  assert.equal(
    sanitizeImageReference('https://abc.supabase.co/storage/v1/object/public/spots/x.webp'),
    null
  );
  assert.equal(sanitizeImageReference('/api/media/spot-123.webp'), '/api/media/spot-123.webp');
  assert.equal(sanitizeImageReference('https://res.cloudinary.com/demo/image/upload/v1/spot.webp'), 'https://res.cloudinary.com/demo/image/upload/v1/spot.webp');
});

test('setMainPhoto and removePhotoFromSpot manage gallery ordering and provenance metadata', () => {
  const initialGallery = ['/api/media/photo1.webp', '/api/media/photo2.webp'];
  const initialMeta = [
    { url: '/api/media/photo1.webp', source: 'Acervo Oficial', rights: 'Uso autorizado', caption: null },
    { url: '/api/media/photo2.webp', source: 'Fotógrafo Local', rights: 'CC-BY', caption: null },
  ];

  const promoted = setMainPhoto(initialGallery, initialMeta, '/api/media/photo2.webp');
  assert.equal(promoted.image, '/api/media/photo2.webp');
  assert.deepEqual(promoted.gallery, ['/api/media/photo2.webp', '/api/media/photo1.webp']);
  assert.equal(promoted.imageSource, 'Fotógrafo Local');
  assert.equal(promoted.imageRights, 'CC-BY');

  const afterRemoveMain = removePhotoFromSpot(
    promoted.image,
    promoted.gallery,
    promoted.galleryMetadata,
    '/api/media/photo2.webp'
  );
  assert.equal(afterRemoveMain.image, '/api/media/photo1.webp');
  assert.deepEqual(afterRemoveMain.gallery, ['/api/media/photo1.webp']);
  assert.equal(afterRemoveMain.imageSource, 'Acervo Oficial');

  const afterRemoveLast = removePhotoFromSpot(
    afterRemoveMain.image,
    afterRemoveMain.gallery,
    afterRemoveMain.galleryMetadata,
    '/api/media/photo1.webp'
  );
  assert.equal(afterRemoveLast.image, null);
  assert.deepEqual(afterRemoveLast.gallery, []);
  assert.equal(afterRemoveLast.imageSource, null);
});
