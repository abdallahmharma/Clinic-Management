
// هذا ملف نائب لأنواع قاعدة بيانات Supabase.
// قم بإنشاء هذا الملف باستخدام Supabase CLI:
// supabase gen types typescript --project-id your-project-id > src/lib/database.types.ts
// أو إذا كنت تستخدم الاستدلال المحلي للمخطط:
// supabase gen types typescript --local > src/lib/database.types.ts

// تعريفات مؤقتة إذا لم يتم إنشاء الملف أعلاه بعد.
// تأكد من أن هذه التعريفات تتطابق مع مخطط قاعدة بياناتك.
//  **مهم:** لتغيير هذا لدعم صور متعددة، يجب عليك تعديل
//  جدول 'patients' في Supabase. يُقترح تغيير العمود 'image_url'
//  إلى 'image_urls' من نوع 'TEXT[]' (مصفوفة نصوص).
//  التعريف أدناه يعكس هذا التغيير المقترح.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          full_name: string | null
          role: string
        }
        Insert: {
          id: string
          full_name?: string | null
          role?: string
        }
        Update: {
          id?: string
          full_name?: string | null
          role?: string
        }
        Relationships: []
      }
      patients: {
        Row: {
          id: string
          name: string
          age: number | null
          phone: string
          image_urls: string[] | null 
          created_at: string 
        }
        Insert: {
          id?: string
          name: string
          age?: number | null
          phone: string
          image_urls?: string[] | null 
          created_at?: string 
        }
        Update: {
          id?: string
          name?: string
          age?: number | null
          phone?: string
          image_urls?: string[] | null 
          created_at?: string 
        }
        Relationships: []
      }
      appointments: {
        Row: {
          id: string
          patient_id: string
          date: string // YYYY-MM-DD
          time: string // HH:MM
          type: string
          status: string
          notes: string | null
          created_by_name?: string | null
          reminder_1h_sent_at?: string | null
          created_at: string
        }
        Insert: {
          id?: string
          patient_id: string
          date: string
          time: string
          type: string
          status?: string
          notes?: string | null
          created_by_name?: string | null
          reminder_1h_sent_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          patient_id?: string
          date?: string
          time?: string
          type?: string
          status?: string
          notes?: string | null
          created_by_name?: string | null
          reminder_1h_sent_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            referencedRelation: "patients"
            referencedColumns: ["id"]
          }
        ]
      }
      push_subscriptions: {
        Row: {
          id: string
          user_id: string | null
          endpoint: string
          p256dh: string
          auth: string
          user_agent: string | null
          device_label: string | null
          is_active: boolean
          last_error: string | null
          last_success_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          endpoint: string
          p256dh: string
          auth: string
          user_agent?: string | null
          device_label?: string | null
          is_active?: boolean
          last_error?: string | null
          last_success_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string | null
          endpoint?: string
          p256dh?: string
          auth?: string
          user_agent?: string | null
          device_label?: string | null
          is_active?: boolean
          last_error?: string | null
          last_success_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      whatsapp_connections: {
        Row: {
          id: string
          connection_mode: string
          connection_status: string
          display_phone_number: string | null
          business_name: string | null
          checklist_state: Json
          last_webhook_at: string | null
          last_error: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          connection_mode?: string
          connection_status?: string
          display_phone_number?: string | null
          business_name?: string | null
          checklist_state?: Json
          last_webhook_at?: string | null
          last_error?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          connection_mode?: string
          connection_status?: string
          display_phone_number?: string | null
          business_name?: string | null
          checklist_state?: Json
          last_webhook_at?: string | null
          last_error?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      whatsapp_messages: {
        Row: {
          id: string
          wa_message_id: string | null
          direction: string
          from_phone: string
          to_phone: string | null
          contact_name: string | null
          patient_id: string | null
          message_type: string
          message_body: string
          request_status: string
          raw_payload: Json | null
          received_at: string
          created_at: string
        }
        Insert: {
          id?: string
          wa_message_id?: string | null
          direction?: string
          from_phone: string
          to_phone?: string | null
          contact_name?: string | null
          patient_id?: string | null
          message_type?: string
          message_body: string
          request_status?: string
          raw_payload?: Json | null
          received_at?: string
          created_at?: string
        }
        Update: {
          id?: string
          wa_message_id?: string | null
          direction?: string
          from_phone?: string
          to_phone?: string | null
          contact_name?: string | null
          patient_id?: string | null
          message_type?: string
          message_body?: string
          request_status?: string
          raw_payload?: Json | null
          received_at?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_patient_id_fkey"
            columns: ["patient_id"]
            referencedRelation: "patients"
            referencedColumns: ["id"]
          }
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
  }
}
