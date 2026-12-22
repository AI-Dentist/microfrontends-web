import '@angular/compiler';
import { buildSchema, print, validate } from 'graphql';
import { describe, expect, it } from 'vitest';
import { MS1_SCHEMA_SDL } from './ms1-schema';
import {
  CANCELAR_MONITOREO_NEGOCIO, CREAR_MONITOREO_NEGOCIO, LISTAR_EJECUCIONES_MONITOREO,
  LISTAR_MONITOREOS_NEGOCIO, PAUSAR_MONITOREO_NEGOCIO, REANUDAR_MONITOREO_NEGOCIO,
} from './supervisor.graphql';

describe('business supervisor GraphQL documents', () => {
  const schema = buildSchema(MS1_SCHEMA_SDL);
  const docs = {
    LISTAR_MONITOREOS_NEGOCIO, LISTAR_EJECUCIONES_MONITOREO, CREAR_MONITOREO_NEGOCIO,
    PAUSAR_MONITOREO_NEGOCIO, REANUDAR_MONITOREO_NEGOCIO, CANCELAR_MONITOREO_NEGOCIO,
  };

  for (const [name, doc] of Object.entries(docs)) {
    it(`${name} validates against the MS1 SDL mirror`, () => {
      expect(validate(schema, doc)).toEqual([]);
    });
  }

  it('selects the notification acceptance fields and the monitor id variable', () => {
    const source = print(LISTAR_EJECUCIONES_MONITOREO);
    expect(source).toContain('aceptadaPorN8n');
    expect(source).toContain('entregaConfirmada');
    expect(source).toContain('$monitoreoId: UUID!');
    expect(print(PAUSAR_MONITOREO_NEGOCIO)).toContain('monitoreoId: $monitoreoId');
  });

  it('keeps the existing agent operations valid (PRESERVE)', () => {
    const query = schema.getQueryType()!.getFields();
    expect(query['listarHistorialAgente']).toBeDefined();
    expect(schema.getMutationType()!.getFields()['ejecutarAgenteErp']).toBeDefined();
  });
});
