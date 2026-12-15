export const doctorScheduleSearchableFields = [
    'id',
    'doctorId',
    'scheduleId',
    'doctor.user.name',
    'doctor.user.email',
]

export const doctorScheduleFilterableFields = [
    'id',
    'doctorId',
    'scheduleId',
    'createdAt',
    'updatedAt',
    'isBooked',
    'schedule.startDateTime',
    'schedule.endDateTime',
]
