// Shared structure and contact identities; translated prose stays in Web.information.
export const cvProfile = {
  email: 'tungchiahui@gmail.com',
  github: 'https://github.com/tungchiahui',
  githubName: 'tungchiahui',
  qq: '2225279276',
  wechat: 'tungchiahui',
  portrait: 'https://cdn.tungchiahui.cn/tungwebsite/assets/images/tungchiahui.webp',
} as const

export const education = [
  ['educationMasterPeriod', 'educationMasterName', 'educationMasterRole', 'educationMasterBody'],
  [
    'educationUndergraduatePeriod',
    'educationUndergraduateName',
    'educationUndergraduateRole',
    'educationUndergraduateBody',
  ],
] as const

export const skills = [
  ['skillProgramming', 'skillProgrammingBody'],
  ['skillRobotics', 'skillRoboticsBody'],
  ['skillNavigation', 'skillNavigationBody'],
  ['skillPlanning', 'skillPlanningBody'],
  ['skillEmbedded', 'skillEmbeddedBody'],
  ['skillMechanical', 'skillMechanicalBody'],
  ['skillTools', 'skillToolsBody'],
] as const

export const experiences = [
  [
    'experienceSentryPeriod',
    'experienceSentryName',
    'experienceSentryRole',
    'experienceSentryBody',
  ],
  ['experienceTeamPeriod', 'experienceTeamName', 'experienceTeamRole', 'experienceTeamBody'],
] as const

export const awardGroups = [
  [
    'nationalAwards',
    [
      'awardRoboconIndividualSecond',
      'awardRoboconTeamSecond',
      'awardRoboconTeamThird',
      'awardRoboconIndividualThird',
      'awardEnergy',
      'awardSkills',
    ],
  ],
  ['provincialAwards', ['awardControl', 'awardDesign']],
] as const
