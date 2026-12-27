"""Seed script for QueuelessBharat development, testing, and India demo coverage (M6.1).

Populates:
1. Platform test identities:
   - Admin: admin@queless.gov.in / queuelessbharat
   - Operator: operator@queless.gov.in / queuelessbharat
   - Citizen: citizen@queless.gov.in / queuelessbharat
2. Baseline test facility (Bhopal AIIMS Central Hospital)
3. Verified representative facilities across 8 major Indian cities:
   - Pune (Showcase city)
   - Mumbai
   - Bengaluru
   - Chennai
   - Kolkata
   - Delhi
   - Lucknow
   - Patna
4. Realistic civic services, counters, and deterministic simulated queue scenarios:
   - Short queue
   - Moderate queue
   - Long queue
   - Different active counter configurations
   - Insufficient-data / unavailable scenarios
   - Closed / halted counter scenario

IMPORTANT PROVENANCE RULE:
All seeded queue values are DEMO / SIMULATED DATA.
Never present seeded values as live, real-time, or actual queue measurements.
"""

import asyncio
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

# Ensure backend root directory is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import get_password_hash
from app.db.session import async_session_factory
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    FacilityOwnership,
    LocationCategory,
    LocationStatus,
    ObservationSource,
    PartnershipStatus,
    PublicationStatus,
    QueueEventType,
    QueueSessionStatus,
    ServiceStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.models import (
    Counter,
    Location,
    QueueEvent,
    QueueSession,
    Service,
    ServiceSession,
    User,
    UserIdentity,
    WaitObservation,
)
from app.schemas.directory import slugify_identifier

# Canonical dataset specifications for verified Indian civic institutions (M6.1)
FACILITY_SPECS = [
    # --- PUNE (Showcase City) ---
    {
        "city": "Pune",
        "state": "Maharashtra",
        "name": "Pune Regional Transport Office (MH-12 RTO)",
        "category": LocationCategory.RTO,
        "address": "38, Dr. Ambedkar Road, Near Sangam Bridge, Pune, Maharashtra 411001",
        "latitude": 18.5293,
        "longitude": 73.8640,
        "services": [
            {
                "name": "Driving Licence Renewal",
                "description": (
                    "Permanent driving licence renewal, biometric re-verification, "
                    "and address endorsement"
                ),
                "counters": [
                    {"name": "Counter 1 - Renewal Verification", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2 - Biometrics & Photo", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [180, 210, 240, 195, 225, 210, 180, 240, 200, 230, 215, 220],
                },
            },
            {
                "name": "Learner Licence Test & Biometrics",
                "description": "Computerized regulatory knowledge exam and learner token issuance",
                "counters": [
                    {"name": "Desk A - Document Verification", "status": CounterStatus.ACTIVE},
                    {"name": "Desk B - Test Terminal Window", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 2,
                    "durations": [120, 135, 140, 125, 130, 145, 130, 120, 135, 140],
                },
            },
            {
                "name": "Vehicle Registration & Transfer",
                "description": (
                    "New vehicle registration clearance and ownership transfer NOC window"
                ),
                "counters": [
                    {"name": "Window 1 - Registration Intake", "status": CounterStatus.ACTIVE},
                    {
                        "name": "Window 2 - NOC & Inspection Clearance",
                        "status": CounterStatus.ACTIVE,
                    },
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 26,
                    "durations": [
                        280,
                        310,
                        330,
                        300,
                        290,
                        320,
                        340,
                        310,
                        295,
                        315,
                        305,
                        325,
                        310,
                        300,
                    ],
                },
            },
        ],
    },
    {
        "city": "Pune",
        "state": "Maharashtra",
        "name": "Sassoon General Hospital",
        "category": LocationCategory.HOSPITAL,
        "address": "Near Pune Railway Station, Jai Prakash Narayan Road, Pune, Maharashtra 411001",
        "latitude": 18.5262,
        "longitude": 73.8710,
        "services": [
            {
                "name": "OPD General Medicine Registration",
                "description": "Central triage registration and physician consultation token",
                "counters": [
                    {"name": "Counter 1 - Senior Citizens & Women", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2 - General OPD", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 3 - General OPD", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 12,
                    "durations": [
                        160,
                        180,
                        200,
                        175,
                        190,
                        180,
                        170,
                        195,
                        185,
                        175,
                        190,
                        180,
                        170,
                        185,
                        190,
                    ],
                },
            },
            {
                "name": "Radiology & Ultrasound Token",
                "description": (
                    "Diagnostic ultrasonography and digital X-ray investigation scheduling"
                ),
                "counters": [
                    {"name": "Window 1 - Imaging Desk", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    # Scenario: Insufficient data (zero completed throughput sessions)
                    "type": "insufficient_data",
                    "waiting_count": 4,
                    "durations": [],
                },
            },
        ],
    },
    {
        "city": "Pune",
        "state": "Maharashtra",
        "name": "Pune Municipal Corporation (PMC Main Building)",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Shivajinagar, Pune, Maharashtra 411005",
        "latitude": 18.5289,
        "longitude": 73.8523,
        "services": [
            {
                "name": "Property Tax Assessment & Payment",
                "description": (
                    "Annual civic property tax self-assessment clearance and payment receipt window"
                ),
                "counters": [
                    {"name": "Counter 1 - Billing Clearance", "status": CounterStatus.ACTIVE},
                    {
                        "name": "Counter 2 - Digital Payment Collection",
                        "status": CounterStatus.ACTIVE,
                    },
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 1,
                    "durations": [140, 150, 160, 145, 155, 150, 140, 160],
                },
            },
            {
                "name": "Birth & Death Certificate Counter",
                "description": (
                    "Vital statistics official certification and civic record extract window"
                ),
                "counters": [
                    {"name": "Window 1 - Certification Desk", "status": CounterStatus.MAINTENANCE},
                ],
                "scenario": {
                    # Scenario: Halted queue (zero active counters)
                    "type": "halted_no_counter",
                    "waiting_count": 5,
                    "durations": [180, 200, 190],
                },
            },
        ],
    },
    # --- MUMBAI ---
    {
        "city": "Mumbai",
        "state": "Maharashtra",
        "name": "Mumbai Central RTO (MH-01 Tardeo)",
        "category": LocationCategory.RTO,
        "address": "Tardeo Road, Tulsiwadi, Tardeo, Mumbai, Maharashtra 400034",
        "latitude": 18.9715,
        "longitude": 72.8164,
        "services": [
            {
                "name": "Permanent Driving Licence Track",
                "description": "Practical test verification and smart-card licence issuance",
                "counters": [
                    {"name": "Counter 1 - Application Intake", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2 - Biometrics Capture", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 10,
                    "durations": [210, 240, 220, 230, 250, 215, 225, 240, 230, 220],
                },
            },
        ],
    },
    {
        "city": "Mumbai",
        "state": "Maharashtra",
        "name": "KEM Hospital Mumbai",
        "category": LocationCategory.HOSPITAL,
        "address": "Acharya Donde Marg, Parel, Mumbai, Maharashtra 400012",
        "latitude": 19.0028,
        "longitude": 72.8427,
        "services": [
            {
                "name": "OPD Specialty Consultation",
                "description": "Specialized tertiary care consultation queue token",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 3", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 30,
                    "durations": [
                        180,
                        200,
                        190,
                        210,
                        195,
                        205,
                        190,
                        185,
                        200,
                        195,
                        210,
                        190,
                        200,
                        195,
                        205,
                    ],
                },
            },
        ],
    },
    {
        "city": "Mumbai",
        "state": "Maharashtra",
        "name": "BMC Civic Centre (Brihanmumbai Municipal Corporation)",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Mahapalika Marg, Dhobi Talao, Fort, Mumbai, Maharashtra 400001",
        "latitude": 18.9416,
        "longitude": 72.8339,
        "services": [
            {
                "name": "Water & Property Tax Desk",
                "description": "Municipal billing assessment and property grievance resolution",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 3,
                    "durations": [150, 160, 140, 155, 165, 150, 145, 155],
                },
            },
        ],
    },
    # --- BENGALURU ---
    {
        "city": "Bengaluru",
        "state": "Karnataka",
        "name": "Bengaluru Central RTO (KA-01 Koramangala)",
        "category": LocationCategory.RTO,
        "address": "BDA Shopping Complex, Koramangala, Bengaluru, Karnataka 560034",
        "latitude": 12.9345,
        "longitude": 77.6226,
        "services": [
            {
                "name": "Driving Licence Smart Card Issuance",
                "description": "Smart-card driving licence printing and dispatch counter",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 9,
                    "durations": [180, 210, 200, 190, 220, 205, 195, 215, 200, 210],
                },
            },
        ],
    },
    {
        "city": "Bengaluru",
        "state": "Karnataka",
        "name": "Victoria Hospital Bengaluru",
        "category": LocationCategory.HOSPITAL,
        "address": "Fort Road, Near City Market, Bengaluru, Karnataka 560002",
        "latitude": 12.9625,
        "longitude": 77.5753,
        "services": [
            {
                "name": "Outpatient Registration Desk",
                "description": "Primary healthcare registration and token dispensing",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 14,
                    "durations": [150, 170, 160, 180, 165, 175, 160, 155, 170, 165, 180, 160],
                },
            },
        ],
    },
    {
        "city": "Bengaluru",
        "state": "Karnataka",
        "name": "BBMP Citizen Service Centre",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "NR Square, Bengaluru, Karnataka 560002",
        "latitude": 12.9675,
        "longitude": 77.5880,
        "services": [
            {
                "name": "Khata Certificate & Property Desk",
                "description": "A-Khata certification, mutation, and revenue extract window",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "insufficient_data",
                    "waiting_count": 3,
                    "durations": [],
                },
            },
        ],
    },
    # --- CHENNAI ---
    {
        "city": "Chennai",
        "state": "Tamil Nadu",
        "name": "Chennai Central RTO (TN-01 Ayanavaram)",
        "category": LocationCategory.RTO,
        "address": "No. 1, Pilkington Road, Ayanavaram, Chennai, Tamil Nadu 600023",
        "latitude": 13.0977,
        "longitude": 80.2366,
        "services": [
            {
                "name": "Licence Endorsement & Renewal",
                "description": "Badge endorsement and commercial transport permit renewal",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 2,
                    "durations": [130, 140, 150, 135, 145, 140, 130, 150],
                },
            },
        ],
    },
    {
        "city": "Chennai",
        "state": "Tamil Nadu",
        "name": "Rajiv Gandhi Government General Hospital",
        "category": LocationCategory.HOSPITAL,
        "address": "EVR Periyar Salai, Park Town, Chennai, Tamil Nadu 600003",
        "latitude": 13.0805,
        "longitude": 80.2785,
        "services": [
            {
                "name": "General Medicine OPD Token",
                "description": "Outpatient clinic token and medical screening desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 22,
                    "durations": [170, 190, 180, 200, 185, 195, 180, 175, 190, 185, 200, 180],
                },
            },
        ],
    },
    {
        "city": "Chennai",
        "state": "Tamil Nadu",
        "name": "Greater Chennai Corporation (Ripon Building)",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Raja Muthiah Salai, Kannappar Thidal, Periyamet, Chennai, Tamil Nadu 600003",
        "latitude": 13.0827,
        "longitude": 80.2755,
        "services": [
            {
                "name": "Revenue & Trade Licence Counter",
                "description": "Commercial establishment licence renewal and civic fees window",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 6,
                    "durations": [180, 200, 190, 210, 195, 205, 190, 200],
                },
            },
        ],
    },
    # --- KOLKATA ---
    {
        "city": "Kolkata",
        "state": "West Bengal",
        "name": "Beltala Public Vehicles Department (RTO Kolkata)",
        "category": LocationCategory.RTO,
        "address": "38, Beltala Road, Bhowanipore, Kolkata, West Bengal 700020",
        "latitude": 22.5276,
        "longitude": 88.3512,
        "services": [
            {
                "name": "Driving Licence & Fitness Certificate",
                "description": "Commercial vehicle fitness token and driving licence counter",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 11,
                    "durations": [200, 220, 210, 230, 215, 225, 210, 220, 215],
                },
            },
        ],
    },
    {
        "city": "Kolkata",
        "state": "West Bengal",
        "name": "SSKM Hospital Kolkata",
        "category": LocationCategory.HOSPITAL,
        "address": "244, AJC Bose Road, Bhowanipore, Kolkata, West Bengal 700020",
        "latitude": 22.5392,
        "longitude": 88.3444,
        "services": [
            {
                "name": "OPD Cardiology & Medicine",
                "description": "Super-specialty cardiology consultation and investigation token",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 3", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 28,
                    "durations": [
                        180,
                        200,
                        190,
                        210,
                        195,
                        205,
                        190,
                        185,
                        200,
                        195,
                        210,
                        190,
                        200,
                        195,
                    ],
                },
            },
        ],
    },
    {
        "city": "Kolkata",
        "state": "West Bengal",
        "name": "Kolkata Municipal Corporation",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "5, S.N. Banerjee Road, Kolkata, West Bengal 700013",
        "latitude": 22.5606,
        "longitude": 88.3534,
        "services": [
            {
                "name": "Assessment & Collection Counter",
                "description": "Municipal rates, taxes, and mutation record collection",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 2,
                    "durations": [140, 150, 160, 145, 155, 150],
                },
            },
        ],
    },
    # --- DELHI ---
    {
        "city": "Delhi",
        "state": "Delhi",
        "name": "Delhi Transport Department (Mall Road RTO)",
        "category": LocationCategory.RTO,
        "address": "5/9 Under Hill Road, Civil Lines, Delhi 110054",
        "latitude": 28.6756,
        "longitude": 77.2224,
        "services": [
            {
                "name": "International Driving Permit & Licence",
                "description": "IDP verification and digitized transport registration desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 7,
                    "durations": [180, 200, 190, 210, 195, 205, 190, 185, 200, 195],
                },
            },
        ],
    },
    {
        "city": "Delhi",
        "state": "Delhi",
        "name": "AIIMS New Delhi",
        "category": LocationCategory.HOSPITAL,
        "address": "Sri Aurobindo Marg, Ansari Nagar East, New Delhi, Delhi 110029",
        "latitude": 28.5672,
        "longitude": 77.2100,
        "services": [
            {
                "name": "Rajkumari Amrit Kaur OPD Desk",
                "description": "Central OPD registration and physician triage token desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 3", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 4", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 35,
                    "durations": [
                        160,
                        180,
                        170,
                        190,
                        175,
                        185,
                        170,
                        165,
                        180,
                        175,
                        190,
                        170,
                        180,
                        175,
                        185,
                        170,
                    ],
                },
            },
        ],
    },
    {
        "city": "Delhi",
        "state": "Delhi",
        "name": "MCD Civic Centre Delhi",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "JLN Marg, Minto Road, New Delhi, Delhi 110002",
        "latitude": 28.6385,
        "longitude": 77.2285,
        "services": [
            {
                "name": "Citizen Services & Property Tax",
                "description": (
                    "Civic grievance reporting, property tax clearance, and mutation services"
                ),
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [170, 190, 180, 200, 185, 195, 180, 175, 190],
                },
            },
        ],
    },
    # --- LUCKNOW ---
    {
        "city": "Lucknow",
        "state": "Uttar Pradesh",
        "name": "Lucknow Transport Office (UP-32 RTO Transport Nagar)",
        "category": LocationCategory.RTO,
        "address": "Transport Nagar, Kanpur Road, Lucknow, Uttar Pradesh 226012",
        "latitude": 26.7820,
        "longitude": 80.8872,
        "services": [
            {
                "name": "Commercial Vehicle & Licence Desk",
                "description": "Commercial badge licensing and vehicle tax clearance desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [190, 210, 200, 220, 205, 215, 200, 210],
                },
            },
        ],
    },
    {
        "city": "Lucknow",
        "state": "Uttar Pradesh",
        "name": "KGMU Hospital Lucknow",
        "category": LocationCategory.HOSPITAL,
        "address": "Shah Mina Road, Chowk, Lucknow, Uttar Pradesh 226003",
        "latitude": 26.8693,
        "longitude": 80.9168,
        "services": [
            {
                "name": "Shatabdi OPD Registration",
                "description": (
                    "Outpatient department registration and specialist consultation token"
                ),
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 25,
                    "durations": [180, 200, 190, 210, 195, 205, 190, 185, 200, 195],
                },
            },
        ],
    },
    {
        "city": "Lucknow",
        "state": "Uttar Pradesh",
        "name": "Lucknow Municipal Corporation (Nagar Nigam)",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Triloki Nath Road, Lalbagh, Lucknow, Uttar Pradesh 226001",
        "latitude": 26.8480,
        "longitude": 80.9425,
        "services": [
            {
                "name": "Public Grievance & Certificates",
                "description": "Municipal certificate issuance and grievance registration window",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 2,
                    "durations": [140, 150, 160, 145, 155, 150, 140],
                },
            },
        ],
    },
    # --- PATNA ---
    {
        "city": "Patna",
        "state": "Bihar",
        "name": "Patna District Transport Office (BR-01 DTO)",
        "category": LocationCategory.RTO,
        "address": "Collectorate Compound, Gandhi Maidan, Patna, Bihar 800001",
        "latitude": 25.6175,
        "longitude": 85.1432,
        "services": [
            {
                "name": "Driving Licence Testing & Approval",
                "description": "Practical test certification and driving licence approval",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 10,
                    "durations": [200, 220, 210, 230, 215, 225, 210, 220],
                },
            },
        ],
    },
    {
        "city": "Patna",
        "state": "Bihar",
        "name": "Patna Medical College and Hospital (PMCH)",
        "category": LocationCategory.HOSPITAL,
        "address": "Ashok Rajpath, Patna, Bihar 800004",
        "latitude": 25.6207,
        "longitude": 85.1580,
        "services": [
            {
                "name": "Emergency & OPD Registration",
                "description": "Emergency triage and OPD consultation token issuance",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 18,
                    "durations": [170, 190, 180, 200, 185, 195, 180, 175, 190, 185, 200],
                },
            },
        ],
    },
    {
        "city": "Patna",
        "state": "Bihar",
        "name": "Patna Municipal Corporation (PMC Head Office)",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Maurya Lok Complex, New Dak Bunglow Road, Patna, Bihar 800001",
        "latitude": 25.6095,
        "longitude": 85.1376,
        "services": [
            {
                "name": "Birth/Death Certificate & Civic Tax",
                "description": "Civil registration certificate and municipal trade tax clearance",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "insufficient_data",
                    "waiting_count": 4,
                    "durations": [],
                },
            },
        ],
    },
    # --- PUNE (Additional Category: COLLEGE) ---
    {
        "city": "Pune",
        "state": "Maharashtra",
        "name": "Fergusson College Campus Office",
        "category": LocationCategory.COLLEGE,
        "address": "FC Road, Shivajinagar, Pune, Maharashtra 411004",
        "latitude": 18.5236,
        "longitude": 73.8415,
        "services": [
            {
                "name": "Admissions & Merit List Verification",
                "description": "Document verification and academic admission seat clearance",
                "counters": [
                    {"name": "Counter 1 - Intake", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2 - Documents", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 7,
                    "durations": [210, 240, 225, 230, 215, 240, 220],
                },
            },
            {
                "name": "Tuition Fee & Scholarship Window",
                "description": "Semester fee collection and scholarship documentation clearance",
                "counters": [
                    {"name": "Window 1", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 2,
                    "durations": [120, 135, 130, 125, 140],
                },
            },
        ],
    },
    # --- BENGALURU (Additional Category: DIAGNOSTIC CENTRE) ---
    {
        "city": "Bengaluru",
        "state": "Karnataka",
        "name": "National Diagnostic Centre (Indiranagar)",
        "category": LocationCategory.DIAGNOSTIC_CENTRE,
        "address": "100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru, Karnataka 560038",
        "latitude": 12.9719,
        "longitude": 77.6412,
        "services": [
            {
                "name": "Fast-Track Blood Sampling",
                "description": "Pathology blood sample collection token desk",
                "counters": [
                    {"name": "Phlebotomy Bay 1", "status": CounterStatus.ACTIVE},
                    {"name": "Phlebotomy Bay 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 4,
                    "durations": [110, 125, 120, 115, 130, 120],
                },
            },
            {
                "name": "Ultrasound & Imaging Token Desk",
                "description": "Diagnostic ultrasound and radiologic scan appointment clearance",
                "counters": [
                    {"name": "Imaging Desk 1", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 6,
                    "durations": [360, 400, 380, 410, 390],
                },
            },
        ],
    },
    # --- HYDERABAD (Telangana) ---
    {
        "city": "Hyderabad",
        "state": "Telangana",
        "name": "Osmania General Hospital",
        "category": LocationCategory.HOSPITAL,
        "address": "Afzal Gunj, Hyderabad, Telangana 500012",
        "latitude": 17.3753,
        "longitude": 78.4744,
        "services": [
            {
                "name": "OPD Specialty Consultation",
                "description": "Outpatient clinic token distribution and medical evaluation",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 12,
                    "durations": [240, 260, 250, 245, 255, 240, 270, 250],
                },
            },
            {
                "name": "Free Pharmacy Window",
                "description": "Government generic medicine and prescription fulfillment",
                "counters": [
                    {"name": "Window 1", "status": CounterStatus.ACTIVE},
                    {"name": "Window 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 5,
                    "durations": [90, 105, 95, 100, 110, 95],
                },
            },
        ],
    },
    {
        "city": "Hyderabad",
        "state": "Telangana",
        "name": "GHMC Citizen Service Centre (Khairatabad)",
        "category": LocationCategory.MUNICIPAL_SERVICE_CENTRE,
        "address": "Opposite Shadan College, Khairatabad, Hyderabad, Telangana 500004",
        "latitude": 17.4065,
        "longitude": 78.4611,
        "services": [
            {
                "name": "Trade Licence & Property Tax",
                "description": "Municipal commercial licensing and property tax assessment",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [180, 200, 190, 210, 185],
                },
            },
        ],
    },
    {
        "city": "Hyderabad",
        "state": "Telangana",
        "name": "Cyberabad Cyber Towers Food Court",
        "category": LocationCategory.CAFETERIA,
        "address": "HITEC City, Madhapur, Hyderabad, Telangana 500081",
        "latitude": 17.4504,
        "longitude": 78.3808,
        "services": [
            {
                "name": "Express Lunch Order & Pickup",
                "description": "Quick-service meal ordering and food dispatch counter",
                "counters": [
                    {"name": "Express Window 1", "status": CounterStatus.ACTIVE},
                    {"name": "Express Window 2", "status": CounterStatus.ACTIVE},
                    {"name": "Express Window 3", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 14,
                    "durations": [65, 75, 70, 60, 80, 70, 65, 75],
                },
            },
        ],
    },
    {
        "city": "Hyderabad",
        "state": "Telangana",
        "name": "State Bank of India (Koti Main Branch)",
        "category": LocationCategory.BANK,
        "address": "Bank Street, Koti, Hyderabad, Telangana 500095",
        "latitude": 17.3871,
        "longitude": 78.4827,
        "services": [
            {
                "name": "Cash & High-Value Transactions",
                "description": "Teller counter for currency deposits, withdrawals, and drafts",
                "counters": [
                    {"name": "Teller 1", "status": CounterStatus.ACTIVE},
                    {"name": "Teller 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 9,
                    "durations": [180, 210, 195, 200, 220, 190],
                },
            },
            {
                "name": "KYC Verification & Account Desk",
                "description": "Mandatory biometrics KYC and account profile verification",
                "counters": [
                    {"name": "Desk A", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 5,
                    "durations": [240, 270, 255, 260],
                },
            },
        ],
    },
    # --- AHMEDABAD (Gujarat) ---
    {
        "city": "Ahmedabad",
        "state": "Gujarat",
        "name": "Ahmedabad Regional Transport Office (GJ-01 Subhash Bridge)",
        "category": LocationCategory.RTO,
        "address": "Subhash Bridge, Sabarmati, Ahmedabad, Gujarat 380027",
        "latitude": 23.0645,
        "longitude": 72.5850,
        "services": [
            {
                "name": "Driving Licence Renewal & Biometrics",
                "description": "Smart card licence renewal, address change, and photo capture",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 10,
                    "durations": [180, 200, 190, 210, 195, 185],
                },
            },
        ],
    },
    {
        "city": "Ahmedabad",
        "state": "Gujarat",
        "name": "Gujarat University Student Facilitation Centre",
        "category": LocationCategory.UNIVERSITY,
        "address": "Navrangpura, Ahmedabad, Gujarat 380009",
        "latitude": 23.0378,
        "longitude": 72.5447,
        "services": [
            {
                "name": "Transcript & Degree Verification",
                "description": "Academic transcript requests and degree certificate verification",
                "counters": [
                    {"name": "Window 1", "status": CounterStatus.ACTIVE},
                    {"name": "Window 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 6,
                    "durations": [240, 270, 250, 260, 245],
                },
            },
        ],
    },
    # --- JAIPUR (Rajasthan) ---
    {
        "city": "Jaipur",
        "state": "Rajasthan",
        "name": "Sawai Man Singh (SMS) Hospital",
        "category": LocationCategory.HOSPITAL,
        "address": "Jawahar Lal Nehru Marg, Jaipur, Rajasthan 302004",
        "latitude": 26.8978,
        "longitude": 75.8153,
        "services": [
            {
                "name": "Dhanwantari OPD Registration",
                "description": "General physician consultation and specialty triage desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 3", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 22,
                    "durations": [150, 165, 160, 170, 155, 165, 150, 175],
                },
            },
        ],
    },
    {
        "city": "Jaipur",
        "state": "Rajasthan",
        "name": "Rajasthan Public Service Centre (Mini Secretariat)",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Bani Park, Jaipur, Rajasthan 302016",
        "latitude": 26.9298,
        "longitude": 75.7925,
        "services": [
            {
                "name": "Jan Aadhaar Card Update & Verification",
                "description": "Family card biometric update and government scheme linkage",
                "counters": [
                    {"name": "Desk 1", "status": CounterStatus.ACTIVE},
                    {"name": "Desk 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [180, 195, 190, 205, 185],
                },
            },
        ],
    },
    # --- GURUGRAM (Haryana) ---
    {
        "city": "Gurugram",
        "state": "Haryana",
        "name": "Mini Secretariat Gurugram",
        "category": LocationCategory.GOVERNMENT_OFFICE,
        "address": "Civil Lines, Near Rajiv Chowk, Gurugram, Haryana 122001",
        "latitude": 28.4552,
        "longitude": 77.0321,
        "services": [
            {
                "name": "Property Registration & Stamp Duty",
                "description": "Conveyance deed clearance and official revenue verification",
                "counters": [
                    {"name": "Registry Desk 1", "status": CounterStatus.ACTIVE},
                    {"name": "Registry Desk 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 11,
                    "durations": [300, 330, 310, 320, 290, 340],
                },
            },
        ],
    },
    {
        "city": "Gurugram",
        "state": "Haryana",
        "name": "Cyber City Express Bistro",
        "category": LocationCategory.RESTAURANT,
        "address": "DLF Cyber City, Building 10, Gurugram, Haryana 122002",
        "latitude": 28.4950,
        "longitude": 77.0895,
        "services": [
            {
                "name": "Table Waiting & Host Desk",
                "description": "Lunch seating queue allocation and dining room assignment",
                "counters": [
                    {"name": "Host Station", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 6,
                    "durations": [1200, 1350, 1260, 1400],
                },
            },
            {
                "name": "Takeaway Parcel Window",
                "description": "Corporate boxed lunch takeaway and quick pickup clearance",
                "counters": [
                    {"name": "Pickup 1", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 4,
                    "durations": [180, 200, 190, 210],
                },
            },
        ],
    },
    # --- NOIDA (Uttar Pradesh) ---
    {
        "city": "Noida",
        "state": "Uttar Pradesh",
        "name": "Noida Authority Administrative Complex Sector 6",
        "category": LocationCategory.MUNICIPAL_SERVICE_CENTRE,
        "address": "Sector 6, Noida, Gautam Buddha Nagar, Uttar Pradesh 201301",
        "latitude": 28.5901,
        "longitude": 77.3195,
        "services": [
            {
                "name": "Citizen Utility Clearance Desk",
                "description": "Water connection, sewerage clearance, and municipal dues window",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 7,
                    "durations": [180, 210, 195, 200, 215],
                },
            },
        ],
    },
    {
        "city": "Noida",
        "state": "Uttar Pradesh",
        "name": "Sharda University Administrative Block",
        "category": LocationCategory.UNIVERSITY,
        "address": "Plot No. 32-34, Knowledge Park III, Greater Noida, Uttar Pradesh 201306",
        "latitude": 28.4727,
        "longitude": 77.4883,
        "services": [
            {
                "name": "Admission Counseling Queue",
                "description": "New undergraduate registration and seat allocation interview",
                "counters": [
                    {"name": "Counseling Desk 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counseling Desk 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 9,
                    "durations": [400, 430, 410, 440, 420],
                },
            },
        ],
    },
    # --- SURAT (Gujarat) ---
    {
        "city": "Surat",
        "state": "Gujarat",
        "name": "Surat Municipal Corporation (SMC Muglisara)",
        "category": LocationCategory.MUNICIPAL_SERVICE_CENTRE,
        "address": "Muglisara, Surat, Gujarat 395003",
        "latitude": 21.1994,
        "longitude": 72.8223,
        "services": [
            {
                "name": "Water Tax & Drainage Clearance Desk",
                "description": "Civic utility assessment and drainage grievance settlement",
                "counters": [
                    {"name": "Window 1", "status": CounterStatus.ACTIVE},
                    {"name": "Window 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 6,
                    "durations": [150, 180, 165, 175, 160],
                },
            },
        ],
    },
    {
        "city": "Surat",
        "state": "Gujarat",
        "name": "New Civil Hospital Surat",
        "category": LocationCategory.HOSPITAL,
        "address": "Majura Gate, Surat, Gujarat 395001",
        "latitude": 21.1738,
        "longitude": 72.8184,
        "services": [
            {
                "name": "General Medicine OPD Registration",
                "description": "Government healthcare OPD token allocation",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 16,
                    "durations": [140, 160, 150, 155, 145, 165, 150],
                },
            },
        ],
    },
    # --- NAGPUR (Maharashtra) ---
    {
        "city": "Nagpur",
        "state": "Maharashtra",
        "name": "Government Medical College and Hospital (GMCH Nagpur)",
        "category": LocationCategory.HOSPITAL,
        "address": "Medical Square, Hanuman Nagar, Nagpur, Maharashtra 440003",
        "latitude": 21.1275,
        "longitude": 79.0984,
        "services": [
            {
                "name": "Super-Specialty OPD Desk",
                "description": "Cardiology, neurology, and nephrology consultation token window",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 14,
                    "durations": [200, 220, 210, 215, 205, 230],
                },
            },
        ],
    },
    {
        "city": "Nagpur",
        "state": "Maharashtra",
        "name": "Nagpur City RTO (MH-31 Giripeth)",
        "category": LocationCategory.RTO,
        "address": "Civil Lines, Giripeth, Nagpur, Maharashtra 440001",
        "latitude": 21.1504,
        "longitude": 79.0707,
        "services": [
            {
                "name": "Driving Licence Smart Card Issuance",
                "description": "Permanent DL biometric verification and token queue",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 12,
                    "durations": [160, 180, 170, 175, 165, 190],
                },
            },
        ],
    },
    # --- INDORE (Madhya Pradesh) ---
    {
        "city": "Indore",
        "state": "Madhya Pradesh",
        "name": "Maharaja Yeshwantrao Hospital (MYH Indore)",
        "category": LocationCategory.HOSPITAL,
        "address": "MY Hospital Road, Sanyogitaganj, Indore, Madhya Pradesh 452001",
        "latitude": 22.7164,
        "longitude": 75.8778,
        "services": [
            {
                "name": "Central OPD Registration Token",
                "description": "Outpatient clinic registration and physician room allotment",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 18,
                    "durations": [150, 170, 160, 165, 155, 175, 160],
                },
            },
        ],
    },
    {
        "city": "Indore",
        "state": "Madhya Pradesh",
        "name": "Indore Municipal Corporation (IMC Head Office)",
        "category": LocationCategory.MUNICIPAL_SERVICE_CENTRE,
        "address": "Narayan Singhania Marg, Shivaji Market, Indore, Madhya Pradesh 452007",
        "latitude": 22.7196,
        "longitude": 75.8577,
        "services": [
            {
                "name": "Property Tax & Billing Counter",
                "description": "Civic assessment, property tax clearance, and garbage cess desk",
                "counters": [
                    {"name": "Window 1", "status": CounterStatus.ACTIVE},
                    {"name": "Window 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 9,
                    "durations": [190, 210, 200, 215, 195],
                },
            },
        ],
    },
    # --- KOCHI (Kerala) ---
    {
        "city": "Kochi",
        "state": "Kerala",
        "name": "Ernakulam General Hospital",
        "category": LocationCategory.HOSPITAL,
        "address": "Hospital Road, Marine Drive, Kochi, Kerala 682011",
        "latitude": 9.9723,
        "longitude": 76.2798,
        "services": [
            {
                "name": "Outpatient Token Desk",
                "description": "Electronic OP token queue for physician consultation",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 13,
                    "durations": [160, 175, 170, 165, 180, 170],
                },
            },
        ],
    },
    {
        "city": "Kochi",
        "state": "Kerala",
        "name": "Grand Cochin Heritage Hotel",
        "category": LocationCategory.HOTEL,
        "address": "Bristow Road, Willingdon Island, Kochi, Kerala 682003",
        "latitude": 9.9575,
        "longitude": 76.2690,
        "services": [
            {
                "name": "Guest Check-in & Concierge Desk",
                "description": "Visitor arrival verification, passport check, and key handover",
                "counters": [
                    {"name": "Reception Desk 1", "status": CounterStatus.ACTIVE},
                    {"name": "Reception Desk 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "short",
                    "waiting_count": 3,
                    "durations": [300, 360, 330, 345],
                },
            },
        ],
    },
    # --- COIMBATORE (Tamil Nadu) ---
    {
        "city": "Coimbatore",
        "state": "Tamil Nadu",
        "name": "Coimbatore Medical College Hospital",
        "category": LocationCategory.HOSPITAL,
        "address": "Trichy Road, Gopalapuram, Coimbatore, Tamil Nadu 641018",
        "latitude": 11.0016,
        "longitude": 76.9691,
        "services": [
            {
                "name": "Token Registration Window",
                "description": "General OPD consultation queue and doctor allocation",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 15,
                    "durations": [150, 165, 155, 170, 160],
                },
            },
        ],
    },
    {
        "city": "Coimbatore",
        "state": "Tamil Nadu",
        "name": "Coimbatore City Municipal Corporation",
        "category": LocationCategory.MUNICIPAL_SERVICE_CENTRE,
        "address": "Big Bazaar Street, Town Hall, Coimbatore, Tamil Nadu 641001",
        "latitude": 10.9967,
        "longitude": 76.9629,
        "services": [
            {
                "name": "Property Tax Collection Counter",
                "description": "Urban local body tax payment and receipt generation desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [180, 200, 190, 210, 185],
                },
            },
        ],
    },
    # --- CHANDIGARH (Union Territory) ---
    {
        "city": "Chandigarh",
        "state": "Chandigarh",
        "name": "Post Graduate Institute of Medical Education and Research (PGIMER)",
        "category": LocationCategory.HOSPITAL,
        "address": "Madhya Marg, Sector 12, Chandigarh 160012",
        "latitude": 30.7656,
        "longitude": 76.7744,
        "services": [
            {
                "name": "Nehru Hospital Central OPD Token",
                "description": "Multi-specialty tertiary healthcare outpatient queue desk",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 3", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "long",
                    "waiting_count": 25,
                    "durations": [240, 260, 250, 270, 245, 265, 255],
                },
            },
        ],
    },
    {
        "city": "Chandigarh",
        "state": "Chandigarh",
        "name": "Chandigarh Transport Undertaking & RTO Sector 17",
        "category": LocationCategory.RTO,
        "address": "ISBT Sector 17, Chandigarh 160017",
        "latitude": 30.7398,
        "longitude": 76.7827,
        "services": [
            {
                "name": "Smart Card Driving Licence Counter",
                "description": "Permanent licence renewal and bio-metric chip encoding",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 8,
                    "durations": [180, 200, 190, 205, 195],
                },
            },
        ],
    },
    # --- VADODARA (Gujarat) ---
    {
        "city": "Vadodara",
        "state": "Gujarat",
        "name": "Sir Sayajirao General Hospital (SSG Hospital)",
        "category": LocationCategory.HOSPITAL,
        "address": "Jail Road, Indira Avenue, Vadodara, Gujarat 390001",
        "latitude": 22.3106,
        "longitude": 73.1926,
        "services": [
            {
                "name": "Medicine OPD Consultation Token",
                "description": "Tertiary hospital general clinical registration and consultation",
                "counters": [
                    {"name": "Counter 1", "status": CounterStatus.ACTIVE},
                    {"name": "Counter 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 14,
                    "durations": [160, 180, 170, 175, 165, 185],
                },
            },
        ],
    },
    {
        "city": "Vadodara",
        "state": "Gujarat",
        "name": "Vadodara Jan Seva Kendra (Collector Office)",
        "category": LocationCategory.PUBLIC_SERVICE_CENTRE,
        "address": "Kothi Compound, Raopura, Vadodara, Gujarat 390001",
        "latitude": 22.3025,
        "longitude": 73.2033,
        "services": [
            {
                "name": "Aadhaar Card & Identity Modification Desk",
                "description": "Aadhaar biometrics update and civil documentation verification",
                "counters": [
                    {"name": "Desk 1", "status": CounterStatus.ACTIVE},
                    {"name": "Desk 2", "status": CounterStatus.ACTIVE},
                ],
                "scenario": {
                    "type": "moderate",
                    "waiting_count": 10,
                    "durations": [240, 270, 255, 260, 245],
                },
            },
        ],
    },
]


async def seed_service_scenario(
    session: AsyncSession,
    service: Service,
    counter: Counter | None,
    scenario: dict,
    now: datetime,
) -> None:
    """Deterministically populates simulated queue sessions and historical throughput.

    All created sessions flow strictly through the pure deterministic queue engine.
    """
    # Check if sessions already seeded for this service
    existing_sessions = await session.execute(
        select(QueueSession.id).where(QueueSession.service_id == service.id).limit(1)
    )
    if existing_sessions.scalar_one_or_none():
        return

    durations: list[int] = scenario.get("durations", [])
    waiting_count: int = scenario.get("waiting_count", 0)

    # 1. Seed completed service sessions (empirical throughput baseline)
    for idx, d in enumerate(durations):
        # Anchor completed events in recent 45 minutes with fresh signals
        offset_seconds = (len(durations) - idx) * 120 + 300
        completed_time = now - timedelta(seconds=offset_seconds)
        started_time = completed_time - timedelta(seconds=d)
        checkin_time = started_time - timedelta(minutes=5)

        qs = QueueSession(
            service_id=service.id,
            user_id=f"simulated-completed-{idx + 1}@queless.demo",
            token_code=f"SIM-{idx + 1:03d}",
            token_is_legacy=False,
            status=QueueSessionStatus.COMPLETED,
            checked_in_at=checkin_time,
            service_started_at=started_time,
            completed_at=completed_time,
        )
        session.add(qs)
        await session.flush()

        # Append lifecycle events
        session.add(
            QueueEvent(
                queue_session_id=qs.id,
                event_type=QueueEventType.CHECKED_IN,
                event_time=checkin_time,
                event_metadata={"mode": "simulated", "scenario": scenario.get("type", "demo")},
            )
        )
        session.add(
            QueueEvent(
                queue_session_id=qs.id,
                event_type=QueueEventType.SERVICE_STARTED,
                event_time=started_time,
                event_metadata={"mode": "simulated"},
            )
        )
        session.add(
            QueueEvent(
                queue_session_id=qs.id,
                event_type=QueueEventType.SERVICE_COMPLETED,
                event_time=completed_time,
                event_metadata={"mode": "simulated", "duration_seconds": d},
            )
        )

        # Service session providing duration observation to the estimator
        session.add(
            ServiceSession(
                queue_session_id=qs.id,
                service_id=service.id,
                counter_id=counter.id if counter else None,
                started_at=started_time,
                completed_at=completed_time,
                duration_seconds=d,
            )
        )

    # 2. Seed active waiting queue sessions (people waiting in line ahead)
    for i in range(waiting_count):
        # Stagger check-in times deterministically
        checkin_time = now - timedelta(seconds=(waiting_count - i) * 60 + 60)
        qs_waiting = QueueSession(
            service_id=service.id,
            user_id=f"Simulated Citizen Token #{i + 1}",
            token_code=f"SIM-W{i + 1:03d}",
            token_is_legacy=False,
            status=QueueSessionStatus.WAITING,
            checked_in_at=checkin_time,
        )
        session.add(qs_waiting)
        await session.flush()

        session.add(
            QueueEvent(
                queue_session_id=qs_waiting.id,
                event_type=QueueEventType.CHECKED_IN,
                event_time=checkin_time,
                event_metadata={"mode": "simulated", "position": i + 1},
            )
        )

    # 3. Add point-in-time observation signal
    active_counters_count = 1 if counter and counter.status == CounterStatus.ACTIVE else 0
    session.add(
        WaitObservation(
            service_id=service.id,
            observed_at=now - timedelta(minutes=3),
            people_ahead=waiting_count,
            reported_wait_minutes=None,
            active_counters=active_counters_count,
            source=ObservationSource.SYSTEM,
        )
    )


ALLOWED_SEED_ENVIRONMENTS: frozenset[str] = frozenset(
    {"development", "dev", "test", "testing", "local"}
)


async def seed() -> None:
    """Executes deterministic seed population.

    Fail-closed security policy:
    Seeding is strictly limited to explicitly recognized development and test environments.
    Missing, empty, unknown, staging, or production environments immediately raise RuntimeError.
    """
    settings = get_settings()
    raw_env = (getattr(settings, "ENVIRONMENT", None) or "").strip().lower()
    if not raw_env or raw_env not in ALLOWED_SEED_ENVIRONMENTS:
        raise RuntimeError(
            f"Seed execution prohibited in '{settings.ENVIRONMENT}' environment! "
            "Seeding is permitted only in explicitly recognized development/test environments. "
            "Production/staging data must be bootstrapped via CLI or administrative tools."
        )

    async with async_session_factory() as session:
        now = datetime.now(UTC)

        # ---------------------------------------------------------
        # 1. Baseline Test Facility (Bhopal AIIMS Central Hospital)
        # ---------------------------------------------------------
        bhopal_stmt = select(Location).where(Location.name == "AIIMS Central Hospital")
        bhopal_loc = (await session.execute(bhopal_stmt)).scalars().first()
        if not bhopal_loc:
            bhopal_loc = Location(
                slug=slugify_identifier("Bhopal AIIMS Central Hospital"),
                name="AIIMS Central Hospital",
                category=LocationCategory.HOSPITAL,
                address="Saket Nagar",
                city="Bhopal",
                city_code=slugify_identifier("Bhopal"),
                state="Madhya Pradesh",
                state_code=slugify_identifier("Madhya Pradesh"),
                timezone="Asia/Kolkata",
                latitude=23.2065,
                longitude=77.4542,
                status=LocationStatus.ACTIVE,
                ownership_type=FacilityOwnership.UNKNOWN,
                verification_status=VerificationStatus.UNVERIFIED,
                partnership_status=PartnershipStatus.UNPARTNERED,
                publication_status=PublicationStatus.DRAFT,
                data_provenance=DataProvenance.SIMULATED,
            )
            session.add(bhopal_loc)
            await session.flush()
            print(f"Created baseline location: {bhopal_loc.name} ({bhopal_loc.id})")

        bhopal_svc_stmt = select(Service).where(
            Service.location_id == bhopal_loc.id, Service.name == "OPD General Medicine"
        )
        bhopal_svc = (await session.execute(bhopal_svc_stmt)).scalars().first()
        if not bhopal_svc:
            bhopal_svc = Service(
                location_id=bhopal_loc.id,
                name="OPD General Medicine",
                description="General OPD consultation queue",
                status=ServiceStatus.ACTIVE,
                publication_status=PublicationStatus.DRAFT,
                data_provenance=DataProvenance.SIMULATED,
                verification_status=VerificationStatus.UNVERIFIED,
            )
            session.add(bhopal_svc)
            await session.flush()
            print(f"Created baseline service: {bhopal_svc.name} ({bhopal_svc.id})")

        bhopal_cnt_stmt = select(Counter).where(
            Counter.service_id == bhopal_svc.id, Counter.name == "Counter 1"
        )
        bhopal_cnt = (await session.execute(bhopal_cnt_stmt)).scalars().first()
        if not bhopal_cnt:
            bhopal_cnt = Counter(
                service_id=bhopal_svc.id,
                name="Counter 1",
                status=CounterStatus.ACTIVE,
            )
            session.add(bhopal_cnt)
            await session.flush()
            print(f"Created baseline counter: {bhopal_cnt.name} ({bhopal_cnt.id})")

        # ---------------------------------------------------------
        # 2. Test Users
        # ---------------------------------------------------------
        admin_stmt = select(User).where(User.email == "admin@queless.gov.in")
        admin = (await session.execute(admin_stmt)).scalars().first()
        if not admin:
            admin_seed_password = (os.getenv("SEED_ADMIN_PASSWORD") or "").strip() or (
                "queuelessbharat"
            )
            admin = User(
                email="admin@queless.gov.in",
                hashed_password=get_password_hash(admin_seed_password),
                full_name="System Administrator",
                role=UserRole.ADMIN,
                is_active=True,
            )
            session.add(admin)
            print("Created admin: admin@queless.gov.in")
        else:
            print(
                "Admin account 'admin@queless.gov.in' already exists. "
                "Preserving existing credentials."
            )

        op_stmt = select(User).where(User.email == "operator@queless.gov.in")
        op = (await session.execute(op_stmt)).scalars().first()
        if not op:
            op = User(
                email="operator@queless.gov.in",
                hashed_password=get_password_hash("queuelessbharat"),
                full_name="",
                role=UserRole.OPERATOR,
                is_active=True,
                assigned_service_id=bhopal_svc.id,
            )
            session.add(op)
            print("Created operator: operator@queless.gov.in")
        else:
            op.hashed_password = get_password_hash("queuelessbharat")
            op.full_name = ""

        cit_stmt = select(User).where(User.email == "citizen@queless.gov.in")
        cit = (await session.execute(cit_stmt)).scalars().first()
        if not cit:
            cit = User(
                email="citizen@queless.gov.in",
                hashed_password=get_password_hash("queuelessbharat"),
                full_name="Citizen Amit Sharma",
                role=UserRole.CITIZEN,
                is_active=True,
            )
            session.add(cit)
            print("Created citizen: citizen@queless.gov.in")
        else:
            cit.hashed_password = get_password_hash("queuelessbharat")
            cit.full_name = "Citizen Amit Sharma"

        await session.flush()
        ident_stmt = select(UserIdentity).where(
            UserIdentity.provider == "google",
            UserIdentity.provider_subject == "google-sub-seed-citizen",
        )
        ident = (await session.execute(ident_stmt)).scalars().first()
        if not ident:
            ident = UserIdentity(
                user_id=cit.id,
                provider="google",
                provider_subject="google-sub-seed-citizen",
                provider_email="citizen@queless.gov.in",
            )
            session.add(ident)
            print("Linked Google identity for citizen: citizen@queless.gov.in")

        # ---------------------------------------------------------
        # 3. India Demo Facility Dataset (M6.1.2 — 20 Urban Markets)
        # ---------------------------------------------------------
        print("Populating India demo facilities across 20 cities...")
        for spec in FACILITY_SPECS:
            loc_stmt = select(Location).where(
                Location.city == spec["city"], Location.name == spec["name"]
            )
            loc = (await session.execute(loc_stmt)).scalars().first()
            if not loc:
                loc = Location(
                    slug=slugify_identifier(f"{spec['city']}-{spec['name']}"),
                    name=spec["name"],
                    category=spec["category"],
                    address=spec["address"],
                    city=spec["city"],
                    city_code=slugify_identifier(spec["city"]),
                    state=spec["state"],
                    state_code=slugify_identifier(spec["state"]),
                    timezone="Asia/Kolkata",
                    latitude=spec["latitude"],
                    longitude=spec["longitude"],
                    status=LocationStatus.ACTIVE,
                    ownership_type=FacilityOwnership.UNKNOWN,
                    verification_status=VerificationStatus.UNVERIFIED,
                    partnership_status=PartnershipStatus.UNPARTNERED,
                    publication_status=PublicationStatus.DRAFT,
                    data_provenance=DataProvenance.SIMULATED,
                )
                session.add(loc)
                await session.flush()
                print(f"  + Added Location: [{spec['city']}] {loc.name}")
            else:
                print(f"  . Location exists: [{spec['city']}] {loc.name}")

            for svc_spec in spec["services"]:
                svc_stmt = select(Service).where(
                    Service.location_id == loc.id, Service.name == svc_spec["name"]
                )
                svc = (await session.execute(svc_stmt)).scalars().first()
                if not svc:
                    svc = Service(
                        location_id=loc.id,
                        name=svc_spec["name"],
                        description=svc_spec["description"],
                        status=ServiceStatus.ACTIVE,
                        publication_status=PublicationStatus.DRAFT,
                        data_provenance=DataProvenance.SIMULATED,
                        verification_status=VerificationStatus.UNVERIFIED,
                    )
                    session.add(svc)
                    await session.flush()
                    print(f"    - Added Service: {svc.name}")

                first_counter: Counter | None = None
                for cnt_spec in svc_spec["counters"]:
                    cnt_stmt = select(Counter).where(
                        Counter.service_id == svc.id, Counter.name == cnt_spec["name"]
                    )
                    cnt = (await session.execute(cnt_stmt)).scalars().first()
                    if not cnt:
                        cnt = Counter(
                            service_id=svc.id,
                            name=cnt_spec["name"],
                            status=cnt_spec["status"],
                        )
                        session.add(cnt)
                        await session.flush()
                        print(f"      * Added Counter: {cnt.name} ({cnt.status})")
                    if first_counter is None:
                        first_counter = cnt

                # Populate deterministic queue simulation scenario
                scenario = svc_spec.get("scenario")
                if scenario:
                    await seed_service_scenario(
                        session=session,
                        service=svc,
                        counter=first_counter,
                        scenario=scenario,
                        now=now,
                    )

        # Assign operator to Admissions & Merit List Verification service
        # for Pune showcase desk
        admissions_stmt = select(Service).where(
            Service.name == "Admissions & Merit List Verification"
        )
        admissions_svc = (await session.execute(admissions_stmt)).scalars().first()
        if admissions_svc:
            op.assigned_service_id = admissions_svc.id
            print(f"Assigned operator to service: {admissions_svc.name} ({admissions_svc.id})")

        await session.commit()
        print("\nDatabase seed completed successfully with verified India demo coverage.")


if __name__ == "__main__":
    asyncio.run(seed())
