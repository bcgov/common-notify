import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm'

/** Tenant-wide progress through the Homepage "Set up your notifications" checklist (V90). */
@Entity('tenant_tutorial')
export class TenantTutorial {
  @PrimaryColumn({
    name: 'tenant_id',
    type: 'uuid',
    primaryKeyConstraintName: 'pk_tenant_tutorial',
  })
  tenantId: string

  @Column({ name: 'get_started_visited', default: false })
  getStartedVisited: boolean

  @Column({ name: 'tenant_settings_visited', default: false })
  tenantSettingsVisited: boolean

  @Column({ name: 'template_created', default: false })
  templateCreated: boolean

  @Column({ name: 'event_created', default: false })
  eventCreated: boolean

  @Column({ default: false })
  dismissed: boolean

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date

  @Column({ name: 'created_by', type: 'varchar', length: 200, nullable: true })
  createdBy: string | null

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date

  @Column({ name: 'updated_by', type: 'varchar', length: 200, nullable: true })
  updatedBy: string | null
}
