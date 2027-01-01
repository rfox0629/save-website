// Generated from the SAVE Supabase project (puewobcjsgfiwcooxsmg).
// Regenerate after a migration rather than widening `any` casts: stale
// types are what let `decision_made_by` sit unwritten without the compiler
// ever noticing.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type BriefApprovalEventKind =
  | "approved"
  | "changes_requested"
  | "published"
  | "unpublished"
  | "withdrawn";

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      assessment_declarations: {
        Row: {
          application_id: string;
          application_status: string | null;
          brief_version_id: string | null;
          declarant_email: string | null;
          declarant_id: string;
          declarant_name: string | null;
          declared_at: string;
          has_disqualifying_conflict: boolean;
          id: string;
          relationships: string;
          role:
            | "assessment_lead"
            | "brief_author"
            | "second_reviewer"
            | "staff_member";
          stage:
            | "inquiry_approval"
            | "formal_decision"
            | "publication"
            | "brief_authoring"
            | "brief_approval"
            | "brief_send_back"
            | "decline_proposal"
            | "decline_approval"
            | "decline_send_back"
            | "stepping_aside";
        };
        Insert: {
          application_id: string;
          application_status?: string | null;
          brief_version_id?: string | null;
          declarant_email?: string | null;
          declarant_id: string;
          declarant_name?: string | null;
          declared_at?: string;
          has_disqualifying_conflict: boolean;
          id?: string;
          relationships: string;
          role:
            | "assessment_lead"
            | "brief_author"
            | "second_reviewer"
            | "staff_member";
          stage:
            | "inquiry_approval"
            | "formal_decision"
            | "publication"
            | "brief_authoring"
            | "brief_approval"
            | "brief_send_back"
            | "decline_proposal"
            | "decline_approval"
            | "decline_send_back"
            | "stepping_aside";
        };
        Update: {
          application_id?: string;
          application_status?: string | null;
          brief_version_id?: string | null;
          declarant_email?: string | null;
          declarant_id?: string;
          declarant_name?: string | null;
          declared_at?: string;
          has_disqualifying_conflict?: boolean;
          id?: string;
          relationships?: string;
          role?:
            | "assessment_lead"
            | "brief_author"
            | "second_reviewer"
            | "staff_member";
          stage?:
            | "inquiry_approval"
            | "formal_decision"
            | "publication"
            | "brief_authoring"
            | "brief_approval"
            | "brief_send_back"
            | "decline_proposal"
            | "decline_approval"
            | "decline_send_back"
            | "stepping_aside";
        };
        Relationships: [
          {
            foreignKeyName: "assessment_declarations_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "assessment_declarations_brief_version_id_fkey";
            columns: ["brief_version_id"];
            isOneToOne: false;
            referencedRelation: "brief_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      brief_approval_events: {
        Row: {
          basis: Json | null;
          actor_email: string | null;
          actor_id: string | null;
          actor_name: string | null;
          application_id: string;
          brief_id: string;
          created_at: string;
          event: BriefApprovalEventKind;
          id: string;
          reason: string | null;
          version_id: string | null;
        };
        Insert: {
          basis?: Json | null;
          actor_email?: string | null;
          actor_id?: string | null;
          actor_name?: string | null;
          application_id: string;
          brief_id: string;
          created_at?: string;
          event: BriefApprovalEventKind;
          id?: string;
          reason?: string | null;
          version_id?: string | null;
        };
        Update: {
          basis?: Json | null;
          actor_email?: string | null;
          actor_id?: string | null;
          actor_name?: string | null;
          application_id?: string;
          brief_id?: string;
          created_at?: string;
          event?: BriefApprovalEventKind;
          id?: string;
          reason?: string | null;
          version_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "brief_approval_events_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "brief_approval_events_brief_id_fkey";
            columns: ["brief_id"];
            isOneToOne: false;
            referencedRelation: "donor_briefs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "brief_approval_events_version_id_fkey";
            columns: ["version_id"];
            isOneToOne: false;
            referencedRelation: "brief_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      brief_versions: {
        Row: {
          application_id: string;
          brief_id: string;
          content: Json;
          content_hash: string;
          created_actor_email: string | null;
          created_actor_name: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          reason: string | null;
          version: number;
        };
        Insert: {
          application_id: string;
          brief_id: string;
          content: Json;
          content_hash: string;
          created_actor_email?: string | null;
          created_actor_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          reason?: string | null;
          version: number;
        };
        Update: {
          application_id?: string;
          brief_id?: string;
          content?: Json;
          content_hash?: string;
          created_actor_email?: string | null;
          created_actor_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          reason?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "brief_versions_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "brief_versions_brief_id_fkey";
            columns: ["brief_id"];
            isOneToOne: false;
            referencedRelation: "donor_briefs";
            referencedColumns: ["id"];
          },
        ];
      };
      applications: {
        Row: {
          evidence_reopened_at: string | null;
          ai_summary: string | null;
          ai_summary_generated_at: string | null;
          created_at: string;
          cycle_year: number | null;
          decision: string | null;
          decision_date: string | null;
          decision_actor_email: string | null;
          decision_actor_id: string | null;
          decision_actor_name: string | null;
          decision_made_by: string | null;
          decision_notes: string | null;
          findings_shared_at: string | null;
          id: string;
          immersive_discernment_notes: string | null;
          immersive_discernment_status: string | null;
          organization_id: string;
          relational_diligence_exception: string | null;
          status: string;
          updated_at: string;
        };
        Insert: {
          evidence_reopened_at?: string | null;
          ai_summary?: string | null;
          ai_summary_generated_at?: string | null;
          created_at?: string;
          cycle_year?: number | null;
          decision?: string | null;
          decision_date?: string | null;
          decision_actor_email?: string | null;
          decision_actor_id?: string | null;
          decision_actor_name?: string | null;
          decision_made_by?: string | null;
          decision_notes?: string | null;
          findings_shared_at?: string | null;
          id?: string;
          immersive_discernment_notes?: string | null;
          immersive_discernment_status?: string | null;
          organization_id: string;
          relational_diligence_exception?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          evidence_reopened_at?: string | null;
          ai_summary?: string | null;
          ai_summary_generated_at?: string | null;
          created_at?: string;
          cycle_year?: number | null;
          decision?: string | null;
          decision_date?: string | null;
          decision_actor_email?: string | null;
          decision_actor_id?: string | null;
          decision_actor_name?: string | null;
          decision_made_by?: string | null;
          decision_notes?: string | null;
          findings_shared_at?: string | null;
          id?: string;
          immersive_discernment_notes?: string | null;
          immersive_discernment_status?: string | null;
          organization_id?: string;
          relational_diligence_exception?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "applications_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      diligence_engagements: {
        Row: {
          application_id: string;
          character_confidence: "low" | "medium" | "high" | null;
          concerns: string[];
          created_actor_email: string | null;
          created_actor_id: string | null;
          created_actor_name: string | null;
          created_at: string;
          created_by: string | null;
          culture_confidence: "low" | "medium" | "high" | null;
          culture_observations: string | null;
          donor_excerpt: string | null;
          follow_ups: Json;
          id: string;
          kind:
            | "internal_leadership_review"
            | "onsite_visit"
            | "shared_meal"
            | "reference_conversation"
            | "video_call"
            | "other";
          leadership_character_observations: string | null;
          linked_voice_alignment_request_id: string | null;
          location: string | null;
          ministry_participants: Json;
          narrative: string | null;
          occurred_on: string | null;
          org_health_confidence: "low" | "medium" | "high" | null;
          org_health_observations: string | null;
          organization_id: string;
          private_notes: string | null;
          save_participants: string[];
          status: "scheduled" | "completed" | "written_up";
          strengths: string[];
          updated_at: string;
          visibility: "internal_only" | "summary_shareable";
        };
        Insert: {
          application_id: string;
          character_confidence?: "low" | "medium" | "high" | null;
          concerns?: string[];
          created_actor_email?: string | null;
          created_actor_id?: string | null;
          created_actor_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          culture_confidence?: "low" | "medium" | "high" | null;
          culture_observations?: string | null;
          donor_excerpt?: string | null;
          follow_ups?: Json;
          id?: string;
          kind:
            | "internal_leadership_review"
            | "onsite_visit"
            | "shared_meal"
            | "reference_conversation"
            | "video_call"
            | "other";
          leadership_character_observations?: string | null;
          linked_voice_alignment_request_id?: string | null;
          location?: string | null;
          ministry_participants?: Json;
          narrative?: string | null;
          occurred_on?: string | null;
          org_health_confidence?: "low" | "medium" | "high" | null;
          org_health_observations?: string | null;
          organization_id: string;
          private_notes?: string | null;
          save_participants?: string[];
          status?: "scheduled" | "completed" | "written_up";
          strengths?: string[];
          updated_at?: string;
          visibility?: "internal_only" | "summary_shareable";
        };
        Update: {
          application_id?: string;
          character_confidence?: "low" | "medium" | "high" | null;
          concerns?: string[];
          created_actor_email?: string | null;
          created_actor_id?: string | null;
          created_actor_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          culture_confidence?: "low" | "medium" | "high" | null;
          culture_observations?: string | null;
          donor_excerpt?: string | null;
          follow_ups?: Json;
          id?: string;
          kind?:
            | "internal_leadership_review"
            | "onsite_visit"
            | "shared_meal"
            | "reference_conversation"
            | "video_call"
            | "other";
          leadership_character_observations?: string | null;
          linked_voice_alignment_request_id?: string | null;
          location?: string | null;
          ministry_participants?: Json;
          narrative?: string | null;
          occurred_on?: string | null;
          org_health_confidence?: "low" | "medium" | "high" | null;
          org_health_observations?: string | null;
          organization_id?: string;
          private_notes?: string | null;
          save_participants?: string[];
          status?: "scheduled" | "completed" | "written_up";
          strengths?: string[];
          updated_at?: string;
          visibility?: "internal_only" | "summary_shareable";
        };
        Relationships: [
          {
            foreignKeyName: "diligence_engagements_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "diligence_engagements_linked_voice_alignment_request_id_fkey";
            columns: ["linked_voice_alignment_request_id"];
            isOneToOne: false;
            referencedRelation: "voice_alignment_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "diligence_engagements_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      documents: {
        Row: {
          application_id: string;
          document_type: string;
          file_name: string;
          file_size_bytes: number | null;
          id: string;
          review_notes: string | null;
          reviewed: boolean;
          reviewer_actor_email: string | null;
          reviewer_actor_id: string | null;
          reviewer_actor_name: string | null;
          reviewer_id: string | null;
          storage_path: string;
          uploaded_at: string;
          uploaded_by: string | null;
        };
        Insert: {
          application_id: string;
          document_type: string;
          file_name: string;
          file_size_bytes?: number | null;
          id?: string;
          review_notes?: string | null;
          reviewed?: boolean;
          reviewer_actor_email?: string | null;
          reviewer_actor_id?: string | null;
          reviewer_actor_name?: string | null;
          reviewer_id?: string | null;
          storage_path: string;
          uploaded_at?: string;
          uploaded_by?: string | null;
        };
        Update: {
          application_id?: string;
          document_type?: string;
          file_name?: string;
          file_size_bytes?: number | null;
          id?: string;
          review_notes?: string | null;
          reviewed?: boolean;
          reviewer_actor_email?: string | null;
          reviewer_actor_id?: string | null;
          reviewer_actor_name?: string | null;
          reviewer_id?: string | null;
          storage_path?: string;
          uploaded_at?: string;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "documents_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      donor_briefs: {
        Row: {
          application_id: string;
          approved_actor_email: string | null;
          approved_actor_id: string | null;
          approved_actor_name: string | null;
          approved_at: string | null;
          approved_version_id: string | null;
          approved_by: string | null;
          cautions: string[];
          commendations: string[];
          generated_actor_email: string | null;
          generated_actor_id: string | null;
          generated_actor_name: string | null;
          generated_at: string;
          generated_by: string | null;
          headline: string | null;
          id: string;
          include_voice_alignment: boolean;
          ministry_description: string | null;
          pdf_path: string | null;
          published: boolean;
          published_at: string | null;
          rationale: string | null;
          recommendation_level: string | null;
          review_outcome: string | null;
          review_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          reviewed_actor_id: string | null;
          reviewed_actor_name: string | null;
          reviewed_actor_email: string | null;
          slug: string | null;
          voice_alignment_statement: string | null;
        };
        Insert: {
          application_id: string;
          approved_actor_email?: string | null;
          approved_actor_id?: string | null;
          approved_actor_name?: string | null;
          approved_at?: string | null;
          approved_version_id?: string | null;
          approved_by?: string | null;
          cautions?: string[];
          commendations?: string[];
          generated_actor_email?: string | null;
          generated_actor_id?: string | null;
          generated_actor_name?: string | null;
          generated_at?: string;
          generated_by?: string | null;
          headline?: string | null;
          id?: string;
          include_voice_alignment?: boolean;
          ministry_description?: string | null;
          pdf_path?: string | null;
          published?: boolean;
          published_at?: string | null;
          rationale?: string | null;
          recommendation_level?: string | null;
          review_outcome?: string | null;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          reviewed_actor_id?: string | null;
          reviewed_actor_name?: string | null;
          reviewed_actor_email?: string | null;
          slug?: string | null;
          voice_alignment_statement?: string | null;
        };
        Update: {
          application_id?: string;
          approved_actor_email?: string | null;
          approved_actor_id?: string | null;
          approved_actor_name?: string | null;
          approved_at?: string | null;
          approved_version_id?: string | null;
          approved_by?: string | null;
          cautions?: string[];
          commendations?: string[];
          generated_actor_email?: string | null;
          generated_actor_id?: string | null;
          generated_actor_name?: string | null;
          generated_at?: string;
          generated_by?: string | null;
          headline?: string | null;
          id?: string;
          include_voice_alignment?: boolean;
          ministry_description?: string | null;
          pdf_path?: string | null;
          published?: boolean;
          published_at?: string | null;
          rationale?: string | null;
          recommendation_level?: string | null;
          review_outcome?: string | null;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          reviewed_actor_id?: string | null;
          reviewed_actor_name?: string | null;
          reviewed_actor_email?: string | null;
          slug?: string | null;
          voice_alignment_statement?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "donor_briefs_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      donor_requests: {
        Row: {
          created_at: string;
          email: string;
          full_name: string;
          giving_focus: string;
          id: string;
          organization: string | null;
          referral_source: string;
          status: "pending" | "approved" | "declined";
        };
        Insert: {
          created_at?: string;
          email: string;
          full_name: string;
          giving_focus: string;
          id?: string;
          organization?: string | null;
          referral_source: string;
          status?: "pending" | "approved" | "declined";
        };
        Update: {
          created_at?: string;
          email?: string;
          full_name?: string;
          giving_focus?: string;
          id?: string;
          organization?: string | null;
          referral_source?: string;
          status?: "pending" | "approved" | "declined";
        };
        Relationships: [];
      };
      external_checks: {
        Row: {
          application_id: string;
          checked_actor_email: string | null;
          checked_actor_id: string | null;
          checked_actor_name: string | null;
          checked_at: string;
          checked_by: string | null;
          id: string;
          raw_result: Json;
          score_impact: number | null;
          source: string;
          status: string;
          summary: string | null;
        };
        Insert: {
          application_id: string;
          checked_actor_email?: string | null;
          checked_actor_id?: string | null;
          checked_actor_name?: string | null;
          checked_at?: string;
          checked_by?: string | null;
          id?: string;
          raw_result?: Json;
          score_impact?: number | null;
          source: string;
          status: string;
          summary?: string | null;
        };
        Update: {
          application_id?: string;
          checked_actor_email?: string | null;
          checked_actor_id?: string | null;
          checked_actor_name?: string | null;
          checked_at?: string;
          checked_by?: string | null;
          id?: string;
          raw_result?: Json;
          score_impact?: number | null;
          source?: string;
          status?: string;
          summary?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "external_checks_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      public_preview: {
        Row: {
          content: Json;
          enabled: boolean;
          id: number;
          updated_at: string;
          updated_by_name: string | null;
        };
        Insert: {
          content: Json;
          enabled?: boolean;
          id?: number;
          updated_at?: string;
          updated_by_name?: string | null;
        };
        Update: {
          content?: Json;
          enabled?: boolean;
          id?: number;
          updated_at?: string;
          updated_by_name?: string | null;
        };
        Relationships: [];
      };
      preview_demonstrations: {
        Row: {
          content: Json;
          organization_id: string;
          updated_at: string;
          updated_by_name: string | null;
        };
        Insert: {
          content: Json;
          organization_id: string;
          updated_at?: string;
          updated_by_name?: string | null;
        };
        Update: {
          content?: Json;
          organization_id?: string;
          updated_at?: string;
          updated_by_name?: string | null;
        };
        Relationships: [];
      };
      preview_links: {
        Row: {
          created_at: string;
          created_by: string | null;
          created_by_name: string | null;
          expires_at: string;
          id: string;
          label: string | null;
          last_opened_at: string | null;
          organization_id: string;
          revoked_at: string | null;
          revoked_by: string | null;
          scope: "ministry" | "staff" | "donor";
          token_hash: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          created_by_name?: string | null;
          expires_at: string;
          id?: string;
          label?: string | null;
          last_opened_at?: string | null;
          organization_id: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          scope: "ministry" | "staff" | "donor";
          token_hash: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          created_by_name?: string | null;
          expires_at?: string;
          id?: string;
          label?: string | null;
          last_opened_at?: string | null;
          organization_id?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          scope?: "ministry" | "staff" | "donor";
          token_hash?: string;
        };
        Relationships: [];
      };
      inquiry_events: {
        Row: {
          actor_id: string | null;
          actor_snapshot_email: string | null;
          actor_snapshot_id: string | null;
          actor_snapshot_name: string | null;
          application_id: string;
          created_at: string;
          id: string;
          kind: "submitted" | "more_info_requested" | "approved" | "rejected";
          ministry_message: string | null;
          occurred_at: string;
          staff_note: string | null;
        };
        Insert: {
          actor_id?: string | null;
          actor_snapshot_email?: string | null;
          actor_snapshot_id?: string | null;
          actor_snapshot_name?: string | null;
          application_id: string;
          created_at?: string;
          id?: string;
          kind: "submitted" | "more_info_requested" | "approved" | "rejected";
          ministry_message?: string | null;
          occurred_at?: string;
          staff_note?: string | null;
        };
        Update: {
          actor_id?: string | null;
          actor_snapshot_email?: string | null;
          actor_snapshot_id?: string | null;
          actor_snapshot_name?: string | null;
          application_id?: string;
          created_at?: string;
          id?: string;
          kind?: "submitted" | "more_info_requested" | "approved" | "rejected";
          ministry_message?: string | null;
          occurred_at?: string;
          staff_note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "inquiry_events_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      inquiry_responses: {
        Row: {
          annual_reach: number | null;
          annual_revenue_range: string | null;
          application_id: string;
          audit_level: string | null;
          baptism_position: string | null;
          board_approved_budget: boolean | null;
          board_compensated: boolean | null;
          board_size: number | null;
          created_at: string;
          denomination: string | null;
          doctrinal_statement_url: string | null;
          files_990: boolean | null;
          financial_investigation: boolean | null;
          funding_rationale: string | null;
          funding_sources: string[];
          gospel_clarity: string | null;
          has_references: boolean | null;
          id: string;
          key_metric: string | null;
          lead_name: string | null;
          legal_action: boolean | null;
          moral_failure: boolean | null;
          ordination_status: string | null;
          raw_data: Json;
          referral_source: string | null;
          scripture_position: string | null;
          submitted_at: string | null;
          theological_education: string | null;
          updated_at: string;
          years_in_role: number | null;
        };
        Insert: {
          annual_reach?: number | null;
          annual_revenue_range?: string | null;
          application_id: string;
          audit_level?: string | null;
          baptism_position?: string | null;
          board_approved_budget?: boolean | null;
          board_compensated?: boolean | null;
          board_size?: number | null;
          created_at?: string;
          denomination?: string | null;
          doctrinal_statement_url?: string | null;
          files_990?: boolean | null;
          financial_investigation?: boolean | null;
          funding_rationale?: string | null;
          funding_sources?: string[];
          gospel_clarity?: string | null;
          has_references?: boolean | null;
          id?: string;
          key_metric?: string | null;
          lead_name?: string | null;
          legal_action?: boolean | null;
          moral_failure?: boolean | null;
          ordination_status?: string | null;
          raw_data?: Json;
          referral_source?: string | null;
          scripture_position?: string | null;
          submitted_at?: string | null;
          theological_education?: string | null;
          updated_at?: string;
          years_in_role?: number | null;
        };
        Update: {
          annual_reach?: number | null;
          annual_revenue_range?: string | null;
          application_id?: string;
          audit_level?: string | null;
          baptism_position?: string | null;
          board_approved_budget?: boolean | null;
          board_compensated?: boolean | null;
          board_size?: number | null;
          created_at?: string;
          denomination?: string | null;
          doctrinal_statement_url?: string | null;
          files_990?: boolean | null;
          financial_investigation?: boolean | null;
          funding_rationale?: string | null;
          funding_sources?: string[];
          gospel_clarity?: string | null;
          has_references?: boolean | null;
          id?: string;
          key_metric?: string | null;
          lead_name?: string | null;
          legal_action?: boolean | null;
          moral_failure?: boolean | null;
          ordination_status?: string | null;
          raw_data?: Json;
          referral_source?: string | null;
          scripture_position?: string | null;
          submitted_at?: string | null;
          theological_education?: string | null;
          updated_at?: string;
          years_in_role?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "inquiry_responses_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: true;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      organizations: {
        Row: {
          assigned_reviewer_id: string | null;
          countries: string[];
          created_at: string;
          dba_name: string | null;
          ein: string | null;
          entity_type: string | null;
          geographic_scope: string[];
          id: string;
          legal_name: string;
          library_visible: boolean;
          notes: string | null;
          primary_focus: string[];
          state_of_incorporation: string | null;
          status: string;
          updated_at: string;
          website_url: string | null;
          year_founded: number | null;
        };
        Insert: {
          assigned_reviewer_id?: string | null;
          countries?: string[];
          created_at?: string;
          dba_name?: string | null;
          ein?: string | null;
          entity_type?: string | null;
          geographic_scope?: string[];
          id?: string;
          legal_name: string;
          library_visible?: boolean;
          notes?: string | null;
          primary_focus?: string[];
          state_of_incorporation?: string | null;
          status?: string;
          updated_at?: string;
          website_url?: string | null;
          year_founded?: number | null;
        };
        Update: {
          assigned_reviewer_id?: string | null;
          countries?: string[];
          created_at?: string;
          dba_name?: string | null;
          ein?: string | null;
          entity_type?: string | null;
          geographic_scope?: string[];
          id?: string;
          legal_name?: string;
          library_visible?: boolean;
          notes?: string | null;
          primary_focus?: string[];
          state_of_incorporation?: string | null;
          status?: string;
          updated_at?: string;
          website_url?: string | null;
          year_founded?: number | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          confidentiality_acknowledged_at: string | null;
          confidentiality_version: string | null;
          invited_at: string | null;
          invited_by: string | null;
          created_at: string;
          display_name: string | null;
          deactivated_at: string | null;
          id: string;
          organization_id: string | null;
          role: "admin" | "reviewer" | "analyst" | "ministry" | "donor";
          updated_at: string;
        };
        Insert: {
          confidentiality_acknowledged_at?: string | null;
          confidentiality_version?: string | null;
          invited_at?: string | null;
          invited_by?: string | null;
          created_at?: string;
          display_name?: string | null;
          deactivated_at?: string | null;
          id: string;
          organization_id?: string | null;
          role: "admin" | "reviewer" | "analyst" | "ministry" | "donor";
          updated_at?: string;
        };
        Update: {
          confidentiality_acknowledged_at?: string | null;
          confidentiality_version?: string | null;
          invited_at?: string | null;
          invited_by?: string | null;
          created_at?: string;
          display_name?: string | null;
          deactivated_at?: string | null;
          id?: string;
          organization_id?: string | null;
          role?: "admin" | "reviewer" | "analyst" | "ministry" | "donor";
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      reviewer_notes: {
        Row: {
          application_id: string;
          created_at: string;
          id: string;
          is_internal: boolean;
          note: string;
          reviewer_actor_email: string | null;
          reviewer_actor_id: string | null;
          reviewer_actor_name: string | null;
          reviewer_id: string | null;
          section: string | null;
          updated_at: string;
        };
        Insert: {
          application_id: string;
          created_at?: string;
          id?: string;
          is_internal?: boolean;
          note: string;
          reviewer_actor_email?: string | null;
          reviewer_actor_id?: string | null;
          reviewer_actor_name?: string | null;
          reviewer_id?: string | null;
          section?: string | null;
          updated_at?: string;
        };
        Update: {
          application_id?: string;
          created_at?: string;
          id?: string;
          is_internal?: boolean;
          note?: string;
          reviewer_actor_email?: string | null;
          reviewer_actor_id?: string | null;
          reviewer_actor_name?: string | null;
          reviewer_id?: string | null;
          section?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reviewer_notes_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      risk_flags: {
        Row: {
          application_id: string;
          category: string;
          description: string;
          flag_code: string;
          flagged_at: string;
          flagged_by: string;
          id: string;
          resolution_notes: string | null;
          resolved: boolean;
          resolved_actor_email: string | null;
          resolved_actor_id: string | null;
          resolved_actor_name: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          severity: "low" | "medium" | "high" | "hard_stop";
        };
        Insert: {
          application_id: string;
          category: string;
          description: string;
          flag_code: string;
          flagged_at?: string;
          flagged_by?: string;
          id?: string;
          resolution_notes?: string | null;
          resolved?: boolean;
          resolved_actor_email?: string | null;
          resolved_actor_id?: string | null;
          resolved_actor_name?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          severity: "low" | "medium" | "high" | "hard_stop";
        };
        Update: {
          application_id?: string;
          category?: string;
          description?: string;
          flag_code?: string;
          flagged_at?: string;
          flagged_by?: string;
          id?: string;
          resolution_notes?: string | null;
          resolved?: boolean;
          resolved_actor_email?: string | null;
          resolved_actor_id?: string | null;
          resolved_actor_name?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          severity?: "low" | "medium" | "high" | "hard_stop";
        };
        Relationships: [
          {
            foreignKeyName: "risk_flags_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      roadmap_items: {
        Row: {
          application_id: string;
          category: string | null;
          created_actor_email: string | null;
          created_actor_id: string | null;
          created_actor_name: string | null;
          created_at: string;
          created_by: string | null;
          detail: string | null;
          due_date: string | null;
          id: string;
          organization_id: string;
          owner: string | null;
          status: "open" | "in_progress" | "verified" | "waived";
          title: string;
          updated_at: string;
        };
        Insert: {
          application_id: string;
          category?: string | null;
          created_actor_email?: string | null;
          created_actor_id?: string | null;
          created_actor_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          detail?: string | null;
          due_date?: string | null;
          id?: string;
          organization_id: string;
          owner?: string | null;
          status?: "open" | "in_progress" | "verified" | "waived";
          title: string;
          updated_at?: string;
        };
        Update: {
          application_id?: string;
          category?: string | null;
          created_actor_email?: string | null;
          created_actor_id?: string | null;
          created_actor_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          detail?: string | null;
          due_date?: string | null;
          id?: string;
          organization_id?: string;
          owner?: string | null;
          status?: "open" | "in_progress" | "verified" | "waived";
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "roadmap_items_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "roadmap_items_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      score_components: {
        Row: {
          awarded_points: number;
          category: string;
          criterion: string;
          id: string;
          max_points: number;
          rationale: string | null;
          score_id: string;
        };
        Insert: {
          awarded_points: number;
          category: string;
          criterion: string;
          id?: string;
          max_points: number;
          rationale?: string | null;
          score_id: string;
        };
        Update: {
          awarded_points?: number;
          category?: string;
          criterion?: string;
          id?: string;
          max_points?: number;
          rationale?: string | null;
          score_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "score_components_score_id_fkey";
            columns: ["score_id"];
            isOneToOne: false;
            referencedRelation: "scores";
            referencedColumns: ["id"];
          },
        ];
      };
      scores: {
        Row: {
          application_id: string;
          calculated_at: string;
          calculated_by: string;
          doctrine_score: number | null;
          external_trust_score: number | null;
          financial_score: number | null;
          fruit_score: number | null;
          governance_score: number | null;
          hard_stop_reason: string | null;
          id: string;
          is_hard_stop: boolean;
          leadership_score: number | null;
          override_actor_email: string | null;
          override_actor_id: string | null;
          override_actor_name: string | null;
          override_by: string | null;
          override_notes: string | null;
          total_score: number | null;
        };
        Insert: {
          application_id: string;
          calculated_at?: string;
          calculated_by?: string;
          doctrine_score?: number | null;
          external_trust_score?: number | null;
          financial_score?: number | null;
          fruit_score?: number | null;
          governance_score?: number | null;
          hard_stop_reason?: string | null;
          id?: string;
          is_hard_stop?: boolean;
          leadership_score?: number | null;
          override_actor_email?: string | null;
          override_actor_id?: string | null;
          override_actor_name?: string | null;
          override_by?: string | null;
          override_notes?: string | null;
          total_score?: number | null;
        };
        Update: {
          application_id?: string;
          calculated_at?: string;
          calculated_by?: string;
          doctrine_score?: number | null;
          external_trust_score?: number | null;
          financial_score?: number | null;
          fruit_score?: number | null;
          governance_score?: number | null;
          hard_stop_reason?: string | null;
          id?: string;
          is_hard_stop?: boolean;
          leadership_score?: number | null;
          override_actor_email?: string | null;
          override_actor_id?: string | null;
          override_actor_name?: string | null;
          override_by?: string | null;
          override_notes?: string | null;
          total_score?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "scores_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      decline_proposals: {
        Row: {
          application_id: string;
          basis: Json;
          id: string;
          outcome: "approved" | "sent_back" | "withdrawn" | "replaced" | null;
          outcome_actor_email: string | null;
          outcome_actor_id: string | null;
          outcome_actor_name: string | null;
          outcome_at: string | null;
          outcome_note: string | null;
          proposed_actor_email: string | null;
          proposed_actor_id: string;
          proposed_actor_name: string | null;
          proposed_at: string;
          reasons: string;
        };
        /** Written only by the database functions, and never changed. */
        Insert: never;
        Update: never;
        Relationships: [];
      };
      staff_audit_events: {
        Row: {
          action: string;
          actor_email: string | null;
          actor_id: string | null;
          actor_name: string | null;
          application_id: string | null;
          details: Json;
          id: string;
          occurred_at: string;
          organization_id: string | null;
          reason: string | null;
          subject_id: string | null;
          subject_label: string | null;
        };
        /** Written only by the database functions, and never changed. */
        Insert: never;
        Update: never;
        Relationships: [];
      };
      vetting_responses: {
        Row: {
          annual_ed_review: boolean | null;
          application_id: string;
          attestation_name: string | null;
          attestation_signed_at: string | null;
          attestation_title: string | null;
          attests_doctrinal_alignment: boolean | null;
          attests_financial_integrity: boolean | null;
          attests_information_is_true: boolean | null;
          beneficiary_feedback: string | null;
          board_confrontation_willingness: number | null;
          board_meeting_frequency: string | null;
          compensation_set_by_board: boolean | null;
          conflict_of_interest_policy: boolean | null;
          created_at: string;
          decision_making_model: string | null;
          discipleship_outcomes: string | null;
          doctrinal_distinctives: string | null;
          doctrinal_non_negotiables: string | null;
          exec_salary_benchmark: string | null;
          family_on_board: boolean | null;
          governance_model: string | null;
          id: string;
          independent_board_count: number | null;
          leader_accountability: string | null;
          leader_conversion_narrative: string | null;
          leader_marital_status: string | null;
          leadership_conflict_notes: string | null;
          ministry_fruit_evidence: string | null;
          overhead_expense_pct: number | null;
          program_expense_pct: number | null;
          public_controversy_notes: string | null;
          raw_data: Json;
          recent_deficit: boolean | null;
          reference_check_summary: string | null;
          reputation_summary: string | null;
          reserve_fund_level: string | null;
          restricted_funds_misused: boolean | null;
          restricted_funds_tracked: boolean | null;
          sacramental_practice: string | null;
          statement_of_faith_alignment: string | null;
          submitted_at: string | null;
          updated_at: string;
          whistleblower_policy: boolean | null;
        };
        Insert: {
          annual_ed_review?: boolean | null;
          application_id: string;
          attestation_name?: string | null;
          attestation_signed_at?: string | null;
          attestation_title?: string | null;
          attests_doctrinal_alignment?: boolean | null;
          attests_financial_integrity?: boolean | null;
          attests_information_is_true?: boolean | null;
          beneficiary_feedback?: string | null;
          board_confrontation_willingness?: number | null;
          board_meeting_frequency?: string | null;
          compensation_set_by_board?: boolean | null;
          conflict_of_interest_policy?: boolean | null;
          created_at?: string;
          decision_making_model?: string | null;
          discipleship_outcomes?: string | null;
          doctrinal_distinctives?: string | null;
          doctrinal_non_negotiables?: string | null;
          exec_salary_benchmark?: string | null;
          family_on_board?: boolean | null;
          governance_model?: string | null;
          id?: string;
          independent_board_count?: number | null;
          leader_accountability?: string | null;
          leader_conversion_narrative?: string | null;
          leader_marital_status?: string | null;
          leadership_conflict_notes?: string | null;
          ministry_fruit_evidence?: string | null;
          overhead_expense_pct?: number | null;
          program_expense_pct?: number | null;
          public_controversy_notes?: string | null;
          raw_data?: Json;
          recent_deficit?: boolean | null;
          reference_check_summary?: string | null;
          reputation_summary?: string | null;
          reserve_fund_level?: string | null;
          restricted_funds_misused?: boolean | null;
          restricted_funds_tracked?: boolean | null;
          sacramental_practice?: string | null;
          statement_of_faith_alignment?: string | null;
          submitted_at?: string | null;
          updated_at?: string;
          whistleblower_policy?: boolean | null;
        };
        Update: {
          annual_ed_review?: boolean | null;
          application_id?: string;
          attestation_name?: string | null;
          attestation_signed_at?: string | null;
          attestation_title?: string | null;
          attests_doctrinal_alignment?: boolean | null;
          attests_financial_integrity?: boolean | null;
          attests_information_is_true?: boolean | null;
          beneficiary_feedback?: string | null;
          board_confrontation_willingness?: number | null;
          board_meeting_frequency?: string | null;
          compensation_set_by_board?: boolean | null;
          conflict_of_interest_policy?: boolean | null;
          created_at?: string;
          decision_making_model?: string | null;
          discipleship_outcomes?: string | null;
          doctrinal_distinctives?: string | null;
          doctrinal_non_negotiables?: string | null;
          exec_salary_benchmark?: string | null;
          family_on_board?: boolean | null;
          governance_model?: string | null;
          id?: string;
          independent_board_count?: number | null;
          leader_accountability?: string | null;
          leader_conversion_narrative?: string | null;
          leader_marital_status?: string | null;
          leadership_conflict_notes?: string | null;
          ministry_fruit_evidence?: string | null;
          overhead_expense_pct?: number | null;
          program_expense_pct?: number | null;
          public_controversy_notes?: string | null;
          raw_data?: Json;
          recent_deficit?: boolean | null;
          reference_check_summary?: string | null;
          reputation_summary?: string | null;
          reserve_fund_level?: string | null;
          restricted_funds_misused?: boolean | null;
          restricted_funds_tracked?: boolean | null;
          sacramental_practice?: string | null;
          statement_of_faith_alignment?: string | null;
          submitted_at?: string | null;
          updated_at?: string;
          whistleblower_policy?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: "vetting_responses_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: true;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
        ];
      };
      voice_alignment_requests: {
        Row: {
          application_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          invite_token: string;
          invited_actor_email: string | null;
          invited_actor_id: string | null;
          invited_actor_name: string | null;
          invited_by: string | null;
          organization_id: string;
          relationship: string | null;
          request_type: "internal" | "external";
          responded_at: string | null;
          respondent_email: string;
          respondent_name: string;
          status: "pending" | "responded";
        };
        Insert: {
          application_id: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          invite_token?: string;
          invited_actor_email?: string | null;
          invited_actor_id?: string | null;
          invited_actor_name?: string | null;
          invited_by?: string | null;
          organization_id: string;
          relationship?: string | null;
          request_type: "internal" | "external";
          responded_at?: string | null;
          respondent_email: string;
          respondent_name: string;
          status?: "pending" | "responded";
        };
        Update: {
          application_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          invite_token?: string;
          invited_actor_email?: string | null;
          invited_actor_id?: string | null;
          invited_actor_name?: string | null;
          invited_by?: string | null;
          organization_id?: string;
          relationship?: string | null;
          request_type?: "internal" | "external";
          responded_at?: string | null;
          respondent_email?: string;
          respondent_name?: string;
          status?: "pending" | "responded";
        };
        Relationships: [
          {
            foreignKeyName: "voice_alignment_requests_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "voice_alignment_requests_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      voice_alignment_responses: {
        Row: {
          additional_comments: string | null;
          application_id: string;
          board_oversight_explanation: string | null;
          board_oversight_rating: number | null;
          concerns: string | null;
          concerns_inconsistencies: string | null;
          growth_areas: string | null;
          id: string;
          internal_culture: string | null;
          is_board_member: boolean | null;
          leader_character: string | null;
          org_leader_description: string | null;
          org_strengths: string | null;
          organization_id: string;
          positive_observations: string | null;
          request_id: string;
          request_type: "internal" | "external";
          respondent_email: string;
          respondent_name: string;
          role_relationship: string | null;
          submitted_at: string;
          support_recommendation: string | null;
          trust_recommendation: string | null;
          years_context_known: string | null;
        };
        Insert: {
          additional_comments?: string | null;
          application_id: string;
          board_oversight_explanation?: string | null;
          board_oversight_rating?: number | null;
          concerns?: string | null;
          concerns_inconsistencies?: string | null;
          growth_areas?: string | null;
          id?: string;
          internal_culture?: string | null;
          is_board_member?: boolean | null;
          leader_character?: string | null;
          org_leader_description?: string | null;
          org_strengths?: string | null;
          organization_id: string;
          positive_observations?: string | null;
          request_id: string;
          request_type: "internal" | "external";
          respondent_email: string;
          respondent_name: string;
          role_relationship?: string | null;
          submitted_at?: string;
          support_recommendation?: string | null;
          trust_recommendation?: string | null;
          years_context_known?: string | null;
        };
        Update: {
          additional_comments?: string | null;
          application_id?: string;
          board_oversight_explanation?: string | null;
          board_oversight_rating?: number | null;
          concerns?: string | null;
          concerns_inconsistencies?: string | null;
          growth_areas?: string | null;
          id?: string;
          internal_culture?: string | null;
          is_board_member?: boolean | null;
          leader_character?: string | null;
          org_leader_description?: string | null;
          org_strengths?: string | null;
          organization_id?: string;
          positive_observations?: string | null;
          request_id?: string;
          request_type?: "internal" | "external";
          respondent_email?: string;
          respondent_name?: string;
          role_relationship?: string | null;
          submitted_at?: string;
          support_recommendation?: string | null;
          trust_recommendation?: string | null;
          years_context_known?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "voice_alignment_responses_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "voice_alignment_responses_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "voice_alignment_responses_request_id_fkey";
            columns: ["request_id"];
            isOneToOne: true;
            referencedRelation: "voice_alignment_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      voice_alignment_summaries: {
        Row: {
          confirmed_actor_email: string | null;
          confirmed_actor_id: string | null;
          confirmed_actor_name: string | null;
          confirmed_at: string | null;
          confirmed_by: string | null;
          confirmed_generated_at: string | null;
          confirmed_note: string | null;
          confirmed_status: string | null;
          application_id: string;
          generated_at: string;
          id: string;
          organization_id: string;
          status:
            | "aligned"
            | "partially_aligned"
            | "misaligned"
            | "insufficient_data";
          summary: Json;
        };
        Insert: {
          confirmed_actor_email?: string | null;
          confirmed_actor_id?: string | null;
          confirmed_actor_name?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          confirmed_generated_at?: string | null;
          confirmed_note?: string | null;
          confirmed_status?: string | null;
          application_id: string;
          generated_at?: string;
          id?: string;
          organization_id: string;
          status:
            | "aligned"
            | "partially_aligned"
            | "misaligned"
            | "insufficient_data";
          summary: Json;
        };
        Update: {
          confirmed_actor_email?: string | null;
          confirmed_actor_id?: string | null;
          confirmed_actor_name?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          confirmed_generated_at?: string | null;
          confirmed_note?: string | null;
          confirmed_status?: string | null;
          application_id?: string;
          generated_at?: string;
          id?: string;
          organization_id?: string;
          status?:
            | "aligned"
            | "partially_aligned"
            | "misaligned"
            | "insufficient_data";
          summary?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "voice_alignment_summaries_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: true;
            referencedRelation: "applications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "voice_alignment_summaries_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      application_assign_reviewer: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_reviewer_id: string;
        };
        Returns: undefined;
      };
      application_set_status: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_expected_status: string | null;
          p_plan: Json | null;
          p_status: string;
        };
        Returns: Json;
      };
      assessment_add_note: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_ministry_facing: boolean;
          p_note: string;
          p_plan: Json | null;
          p_section: string | null;
        };
        Returns: Json;
      };
      assessment_decide: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_approved_at: string | null;
          p_decision: string;
          p_declaration: Json | null;
          p_notes: string;
          p_plan: Json | null;
        };
        Returns: Json;
      };
      decline_proposal_open: {
        Args: { p_application_id: string };
        Returns: Json;
      };
      assessment_propose_decline: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_declaration: Json | null;
          p_reasons: string;
        };
        Returns: Json;
      };
      assessment_approve_decline: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_declaration: Json | null;
          p_proposal_id: string;
        };
        Returns: Json;
      };
      assessment_send_back_decline: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_declaration: Json | null;
          p_note: string;
          p_proposal_id: string;
        };
        Returns: Json;
      };
      assessment_withdraw_decline: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_proposal_id: string;
        };
        Returns: Json;
      };
      staff_conflicts: {
        Args: { p_person_id: string };
        Returns: string[];
      };
      assessment_declare_conflict: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_relationships: string;
          p_role: string;
          p_stage: string;
        };
        Returns: Json;
      };
      assessment_override_score: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_category: string;
          p_plan: Json | null;
          p_reason: string;
          p_score: number;
        };
        Returns: Json;
      };
      assessment_record_evaluation: {
        Args: {
          p_actor: Json | null;
          p_application_id: string;
          p_plan: Json | null;
          p_results: Json;
        };
        Returns: Json;
      };
      assessment_resolve_flag: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_flag_id: string;
          p_note: string;
          p_plan: Json | null;
        };
        Returns: Json;
      };
      assessment_review_document: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_document_id: string;
          p_plan: Json | null;
          p_reviewed: boolean;
        };
        Returns: Json;
      };
      assessment_report_material_change: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_plan: Json | null;
          p_reason: string;
        };
        Returns: Json;
      };
      assessment_save_check: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_check: Json;
          p_plan: Json | null;
        };
        Returns: Json;
      };
      assessment_save_engagement: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_engagement_id: string | null;
          p_fields: Json;
          p_plan: Json | null;
        };
        Returns: Json;
      };
      assessment_set_relational_exception: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_exception: string | null;
          p_expected: string | null;
          p_plan: Json | null;
          p_reason: string | null;
        };
        Returns: Json;
      };
      brief_approval_basis: {
        Args: {
          p_application_id: string;
        };
        Returns: Json;
      };
      brief_document_inputs: {
        Args: {
          p_application_id: string;
        };
        Returns: Json;
      };
      brief_review_approve: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_basis: Json | null;
          p_declaration: Json | null;
          p_plan: Json | null;
        };
        Returns: Json;
      };
      brief_review_send_back: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_declaration: Json | null;
          p_note: string;
          p_plan: Json | null;
        };
        Returns: Json;
      };
      brief_save: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_declaration: Json | null;
          p_expected: Json | null;
          p_plan: Json | null;
          p_reason: string;
          p_slug: string;
          p_wording: Json;
        };
        Returns: Json;
      };
      brief_full: {
        Args: { p_slug: string };
        Returns: Json;
      };
      brief_library: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      brief_public_summary: {
        Args: { p_slug: string };
        Returns: Json;
      };
      brief_set_published: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_approved_at: string | null;
          p_declaration: Json | null;
          p_plan: Json | null;
          p_published: boolean;
          p_reason: string | null;
        };
        Returns: Json;
      };
      brief_withdraw_approval: {
        Args: {
          p_actor_email: string | null;
          p_actor_id: string | null;
          p_actor_name: string | null;
          p_brief_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      evidence_collection_set: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_open: boolean;
          p_plan: Json | null;
          p_reason: string;
        };
        Returns: Json;
      };
      inquiry_decide: {
        Args: {
          p_action: string;
          p_actor: Json;
          p_application_id: string;
          p_cycle_year: number | null;
          p_declaration: Json | null;
          p_ministry_message: string | null;
          p_plan: Json | null;
          p_staff_note: string | null;
        };
        Returns: Json;
      };
      preview_link_create: {
        Args: {
          p_actor: Json;
          p_link: Json;
        };
        Returns: string;
      };
      preview_link_revoke: {
        Args: {
          p_actor: Json;
          p_link_id: string;
        };
        Returns: undefined;
      };
      staff_account_change: {
        Args: {
          p_actor: Json;
          p_change: string;
          p_display_name: string | null;
          p_email: string | null;
          p_reason: string | null;
          p_role: string | null;
          p_user_id: string;
        };
        Returns: undefined;
      };
      staff_record_access: {
        Args: {
          p_action: string;
          p_actor: Json;
          p_application_id: string;
          p_details: Json;
        };
        Returns: undefined;
      };
      staff_record_own_security: {
        Args: {
          p_action: string;
          p_actor: Json;
          p_display_name: string | null;
          p_version: string | null;
        };
        Returns: undefined;
      };
      voice_alignment_confirm_status: {
        Args: {
          p_actor: Json;
          p_application_id: string;
          p_generated_at: string;
          p_note: string | null;
          p_plan: Json | null;
          p_status: string;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;

export type Organizations =
  Database["public"]["Tables"]["organizations"]["Row"];
export type Applications = Database["public"]["Tables"]["applications"]["Row"];
export type InquiryResponse =
  Database["public"]["Tables"]["inquiry_responses"]["Row"];
export type VettingResponse =
  Database["public"]["Tables"]["vetting_responses"]["Row"];
export type Score = Database["public"]["Tables"]["scores"]["Row"];
export type ScoreComponent =
  Database["public"]["Tables"]["score_components"]["Row"];
export type RiskFlag = Database["public"]["Tables"]["risk_flags"]["Row"];
export type ReviewerNote =
  Database["public"]["Tables"]["reviewer_notes"]["Row"];
export type Document = Database["public"]["Tables"]["documents"]["Row"];
export type ExternalCheck =
  Database["public"]["Tables"]["external_checks"]["Row"];
export type DonorBrief = Database["public"]["Tables"]["donor_briefs"]["Row"];
export type BriefVersion =
  Database["public"]["Tables"]["brief_versions"]["Row"];
export type BriefApprovalEvent =
  Database["public"]["Tables"]["brief_approval_events"]["Row"];
export type StaffAuditEvent =
  Database["public"]["Tables"]["staff_audit_events"]["Row"];
export type AssessmentDeclaration =
  Database["public"]["Tables"]["assessment_declarations"]["Row"];
export type DonorRequest =
  Database["public"]["Tables"]["donor_requests"]["Row"];
export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type VoiceAlignmentRequest =
  Database["public"]["Tables"]["voice_alignment_requests"]["Row"];
export type VoiceAlignmentResponse =
  Database["public"]["Tables"]["voice_alignment_responses"]["Row"];
export type VoiceAlignmentSummaryRecord =
  Database["public"]["Tables"]["voice_alignment_summaries"]["Row"];
export type DiligenceEngagement =
  Database["public"]["Tables"]["diligence_engagements"]["Row"];
export type RoadmapItem = Database["public"]["Tables"]["roadmap_items"]["Row"];
export type PreviewLink = Database["public"]["Tables"]["preview_links"]["Row"];
