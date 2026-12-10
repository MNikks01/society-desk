import type pg from "pg";
import type { PageQuery } from "../../lib/params.js";
import type { Category } from "../tickets/domain.js";

export interface Society {
  name: string;
  waPhoneNumberId: string | null;
}
export interface Resident {
  id: number;
  phone: string;
  flat: string;
  name: string;
}
export interface Vendor {
  id: number;
  name: string;
  phone: string;
  categories: Category[];
  active: boolean;
}

interface VendorRow {
  id: string;
  name: string;
  phone: string;
  categories: Category[];
  active: boolean;
}
const toVendor = (r: VendorRow): Vendor => ({ id: Number(r.id), name: r.name, phone: r.phone, categories: r.categories, active: r.active });

/** The society's own records: its WhatsApp number, residents by phone, and vendors by trade. */
export class SocietyRepository {
  constructor(private readonly pool: pg.Pool) {}

  async get(owner: number): Promise<Society | undefined> {
    const { rows } = await this.pool.query<{ name: string; wa_phone_number_id: string | null }>(
      "SELECT name, wa_phone_number_id FROM societies WHERE api_key_id = $1",
      [owner],
    );
    return rows[0] && { name: rows[0].name, waPhoneNumberId: rows[0].wa_phone_number_id };
  }

  /** Throws a unique violation if another society already uses the WhatsApp number. */
  async put(owner: number, s: Society): Promise<void> {
    await this.pool.query(
      `INSERT INTO societies (api_key_id, name, wa_phone_number_id) VALUES ($1, $2, $3)
       ON CONFLICT (api_key_id) DO UPDATE SET name = EXCLUDED.name, wa_phone_number_id = EXCLUDED.wa_phone_number_id, updated_at = now()`,
      [owner, s.name, s.waPhoneNumberId],
    );
  }

  /** The society (API key) a WhatsApp Business number belongs to. */
  async ownerOfNumber(phoneNumberId: string): Promise<number | undefined> {
    const { rows } = await this.pool.query<{ api_key_id: string }>("SELECT api_key_id FROM societies WHERE wa_phone_number_id = $1", [
      phoneNumberId,
    ]);
    return rows[0] && Number(rows[0].api_key_id);
  }

  async upsertResident(owner: number, r: Omit<Resident, "id">): Promise<Resident> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO residents (api_key_id, phone, flat, name) VALUES ($1, $2, $3, $4)
       ON CONFLICT (api_key_id, phone) DO UPDATE SET flat = EXCLUDED.flat, name = EXCLUDED.name RETURNING id`,
      [owner, r.phone, r.flat, r.name],
    );
    return { id: Number(rows[0]!.id), ...r };
  }

  async residents(owner: number, page: PageQuery): Promise<Resident[]> {
    const { rows } = await this.pool.query<{ id: string; phone: string; flat: string; name: string }>(
      "SELECT id, phone, flat, name FROM residents WHERE api_key_id = $1 ORDER BY flat, id LIMIT $2 OFFSET $3",
      [owner, page.limit, page.offset],
    );
    return rows.map((r) => ({ id: Number(r.id), phone: r.phone, flat: r.flat, name: r.name }));
  }

  /** Throws a unique violation if the society already has a vendor with this phone. */
  async createVendor(owner: number, v: Omit<Vendor, "id" | "active">): Promise<Vendor> {
    const { rows } = await this.pool.query<VendorRow>(
      "INSERT INTO vendors (api_key_id, name, phone, categories) VALUES ($1, $2, $3, $4) RETURNING id, name, phone, categories, active",
      [owner, v.name, v.phone, v.categories],
    );
    return toVendor(rows[0]!);
  }

  async updateVendor(owner: number, id: number, u: { active?: boolean | undefined; categories?: Category[] | undefined }) {
    const { rows } = await this.pool.query<VendorRow>(
      `UPDATE vendors SET active = coalesce($3, active), categories = coalesce($4, categories)
       WHERE api_key_id = $1 AND id = $2 RETURNING id, name, phone, categories, active`,
      [owner, id, u.active ?? null, u.categories ?? null],
    );
    return rows[0] && toVendor(rows[0]);
  }

  async vendors(owner: number, page: PageQuery): Promise<Vendor[]> {
    const { rows } = await this.pool.query<VendorRow>(
      "SELECT id, name, phone, categories, active FROM vendors WHERE api_key_id = $1 ORDER BY name, id LIMIT $2 OFFSET $3",
      [owner, page.limit, page.offset],
    );
    return rows.map(toVendor);
  }
}
