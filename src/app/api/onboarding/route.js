import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimiter } from "@/lib/redis";
import { onboardingSubmissionSchema } from "@/lib/validations/onboarding";
import { calculateSkillGap } from "@/lib/jdParser";

export async function POST(req) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in to complete onboarding." },
        { status: 401 }
      );
    }

    const userId = session.user.id;

    // Rate limiting check
    if (rateLimiter) {
      try {
        const { success } = await rateLimiter.limit(`onboarding_${userId}`);
        if (!success) {
          return NextResponse.json(
            { error: "Too many requests. Please wait a moment before trying again." },
            { status: 429 }
          );
        }
      } catch (err) {
        console.warn("Rate limiter warning:", err);
      }
    }

    const body = await req.json();

    // Validate request payload
    const validationResult = onboardingSubmissionSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { profile, targetRole, resumeAnalysis, jdAnalysis } = validationResult.data;

    // Execute database transaction to save profile, target role, optional resume/JD analysis, and onboarding status
    const result = await prisma.$transaction(async (tx) => {
      // 1. Upsert Candidate Profile
      const savedProfile = await tx.profile.upsert({
        where: { userId },
        update: {
          headline: profile.headline,
          bio: profile.bio || null,
          experienceYears: profile.experienceYears,
          seniorityLevel: profile.seniorityLevel,
          skills: profile.skills,
          githubUrl: profile.githubUrl || null,
          linkedinUrl: profile.linkedinUrl || null,
        },
        create: {
          userId,
          headline: profile.headline,
          bio: profile.bio || null,
          experienceYears: profile.experienceYears,
          seniorityLevel: profile.seniorityLevel,
          skills: profile.skills,
          githubUrl: profile.githubUrl || null,
          linkedinUrl: profile.linkedinUrl || null,
        },
      });

      // 2. Upsert Target Role linked to Profile
      const savedTargetRole = await tx.targetRole.upsert({
        where: { profileId: savedProfile.id },
        update: {
          roleTitle: targetRole.roleTitle,
          companyType: targetRole.companyType,
          jobDescription: targetRole.jobDescription || null,
          focusTopics: targetRole.focusTopics,
          difficulty: targetRole.difficulty,
        },
        create: {
          profileId: savedProfile.id,
          roleTitle: targetRole.roleTitle,
          companyType: targetRole.companyType,
          jobDescription: targetRole.jobDescription || null,
          focusTopics: targetRole.focusTopics,
          difficulty: targetRole.difficulty,
        },
      });

      // 2b. Persist ResumeAnalysis if uploaded during Step 1
      let savedResume = null;
      if (resumeAnalysis && typeof resumeAnalysis === "object") {
        const parsedResume = resumeAnalysis.data || resumeAnalysis;
        const meta = resumeAnalysis.fileMetadata || {};
        savedResume = await tx.resumeAnalysis.upsert({
          where: { profileId: savedProfile.id },
          update: {
            fileName: meta.fileName || parsedResume.fileName || null,
            fileSize: meta.fileSize || parsedResume.fileSize || null,
            rawText: meta.rawText || parsedResume.rawText || null,
            candidateName: parsedResume.candidateName || null,
            headline: parsedResume.headline || profile.headline || null,
            totalYearsExp: parsedResume.totalYearsExp ?? profile.experienceYears ?? 0,
            seniorityLevel: parsedResume.seniorityLevel || profile.seniorityLevel || "MID",
            skills: parsedResume.skills || [],
            technologies: parsedResume.technologies || [],
            experience: parsedResume.experience || [],
            projects: parsedResume.projects || [],
            education: parsedResume.education || [],
          },
          create: {
            profileId: savedProfile.id,
            fileName: meta.fileName || parsedResume.fileName || null,
            fileSize: meta.fileSize || parsedResume.fileSize || null,
            rawText: meta.rawText || parsedResume.rawText || null,
            candidateName: parsedResume.candidateName || null,
            headline: parsedResume.headline || profile.headline || null,
            totalYearsExp: parsedResume.totalYearsExp ?? profile.experienceYears ?? 0,
            seniorityLevel: parsedResume.seniorityLevel || profile.seniorityLevel || "MID",
            skills: parsedResume.skills || [],
            technologies: parsedResume.technologies || [],
            experience: parsedResume.experience || [],
            projects: parsedResume.projects || [],
            education: parsedResume.education || [],
          },
        });
      }

      // 2c. Persist JdAnalysis if uploaded during Step 2 (recomputing skillGap if resume is now available)
      if (jdAnalysis && typeof jdAnalysis === "object") {
        const parsedJd = jdAnalysis.data || jdAnalysis;
        const meta = jdAnalysis.fileMetadata || {};
        const resumeForGap =
          savedResume ||
          (await tx.resumeAnalysis.findUnique({ where: { profileId: savedProfile.id } }));
        const computedSkillGap = resumeForGap
          ? calculateSkillGap(resumeForGap, parsedJd)
          : jdAnalysis.skillGap || parsedJd.skillGap || null;

        await tx.jdAnalysis.upsert({
          where: { targetRoleId: savedTargetRole.id },
          update: {
            fileName: meta.fileName || parsedJd.fileName || null,
            fileSize: meta.fileSize || parsedJd.fileSize || null,
            rawText: meta.rawText || parsedJd.rawText || null,
            roleTitle: parsedJd.roleTitle || savedTargetRole.roleTitle,
            seniorityLevel: parsedJd.seniorityLevel || "MID",
            companyType: parsedJd.companyType || savedTargetRole.companyType,
            requiredSkills: parsedJd.requiredSkills || [],
            requiredTechnologies: parsedJd.requiredTechnologies || [],
            responsibilities: parsedJd.responsibilities || [],
            roleExpectations: parsedJd.roleExpectations || {},
            keyFocusAreas: parsedJd.keyFocusAreas || [],
            skillGap: computedSkillGap,
          },
          create: {
            targetRoleId: savedTargetRole.id,
            fileName: meta.fileName || parsedJd.fileName || null,
            fileSize: meta.fileSize || parsedJd.fileSize || null,
            rawText: meta.rawText || parsedJd.rawText || null,
            roleTitle: parsedJd.roleTitle || savedTargetRole.roleTitle,
            seniorityLevel: parsedJd.seniorityLevel || "MID",
            companyType: parsedJd.companyType || savedTargetRole.companyType,
            requiredSkills: parsedJd.requiredSkills || [],
            requiredTechnologies: parsedJd.requiredTechnologies || [],
            responsibilities: parsedJd.responsibilities || [],
            roleExpectations: parsedJd.roleExpectations || {},
            keyFocusAreas: parsedJd.keyFocusAreas || [],
            skillGap: computedSkillGap,
          },
        });
      }

      // 3. Mark User as onboarded
      await tx.user.update({
        where: { id: userId },
        data: { isOnboarded: true },
      });

      return { profile: savedProfile, targetRole: savedTargetRole };
    });

    return NextResponse.json({
      success: true,
      message: "Onboarding completed successfully!",
      data: result,
    });
  } catch (error) {
    console.error("Error in POST /api/onboarding:", error);
    return NextResponse.json(
      { error: "Internal server error. Failed to save onboarding details." },
      { status: 500 }
    );
  }
}

export async function GET(req) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized." },
        { status: 401 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        isOnboarded: true,
        profile: {
          include: {
            targetRole: true,
          },
        },
      },
    });

    return NextResponse.json({
      success: true,
      user,
    });
  } catch (error) {
    console.error("Error in GET /api/onboarding:", error);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 }
    );
  }
}
