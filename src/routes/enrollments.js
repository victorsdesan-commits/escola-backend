const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

/**
 * GET /api/enrollments
 * Listar matrículas com filtros e paginação
 */
router.get('/', [
  authenticateToken,
  query('page').optional().isInt({ min: 1 }).withMessage('Página deve ser um número positivo.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limite deve ser entre 1 e 100.'),
  query('studentId').optional().isUUID().withMessage('ID do aluno inválido.'),
  query('classId').optional().isUUID().withMessage('ID da turma inválido.'),
  query('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED', 'DROPPED']).withMessage('Status inválido.'),
  query('year').optional().isInt({ min: 2020, max: 2030 }).withMessage('Ano inválido.'),
  query('semester').optional().isInt({ min: 1, max: 2 }).withMessage('Semestre deve ser 1 ou 2.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Parâmetros inválidos.',
        details: errors.array()
      });
    }

    const {
      page = 1,
      limit = 10,
      studentId,
      classId,
      status,
      year,
      semester
    } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    // Construir filtros
    const where = {};
    
    if (studentId) {
      where.studentId = studentId;
    }
    
    if (classId) {
      where.classId = classId;
    }
    
    if (status) {
      where.status = status;
    }

    // Filtros por ano/semestre da turma
    if (year || semester) {
      where.class = {};
      if (year) where.class.year = parseInt(year);
      if (semester) where.class.semester = parseInt(semester);
    }

    // Buscar matrículas
    const [enrollments, total] = await Promise.all([
      prisma.enrollment.findMany({
        where,
        skip,
        take,
        include: {
          student: {
            select: {
              id: true,
              name: true,
              email: true,
              enrollment: true,
              photoUrl: true,
              status: true
            }
          },
          class: {
            select: {
              id: true,
              name: true,
              year: true,
              semester: true,
              status: true,
              teacher: {
                select: {
                  id: true,
                  name: true,
                  subject: true
                }
              }
            }
          }
        },
        orderBy: [
          { enrolledAt: 'desc' }
        ]
      }),
      prisma.enrollment.count({ where })
    ]);

    const totalPages = Math.ceil(total / take);

    res.json({
      enrollments,
      pagination: {
        page: parseInt(page),
        limit: take,
        total,
        totalPages,
        hasNext: parseInt(page) < totalPages,
        hasPrev: parseInt(page) > 1
      }
    });
  } catch (error) {
    console.error('Erro ao listar matrículas:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/enrollments/:id
 * Obter matrícula por ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const enrollment = await prisma.enrollment.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            email: true,
            enrollment: true,
            phone: true,
            birthDate: true,
            address: true,
            photoUrl: true,
            status: true,
            createdAt: true
          }
        },
        class: {
          select: {
            id: true,
            name: true,
            description: true,
            year: true,
            semester: true,
            maxStudents: true,
            status: true,
            teacher: {
              select: {
                id: true,
                name: true,
                email: true,
                subject: true,
                phone: true
              }
            }
          }
        }
      }
    });

    if (!enrollment) {
      return res.status(404).json({
        error: 'Matrícula não encontrada.'
      });
    }

    res.json({ enrollment });
  } catch (error) {
    console.error('Erro ao buscar matrícula:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/enrollments
 * Criar nova matrícula
 */
router.post('/', [
  authenticateToken,
  requireAdmin,
  body('studentId').isUUID().withMessage('ID do aluno inválido.'),
  body('classId').isUUID().withMessage('ID da turma inválido.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED', 'DROPPED']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const {
      studentId,
      classId,
      status = 'ACTIVE'
    } = req.body;

    // Verificar se aluno existe e está ativo
    const student = await prisma.student.findUnique({
      where: { id: studentId }
    });

    if (!student) {
      return res.status(400).json({
        error: 'Aluno não encontrado.'
      });
    }

    if (student.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'Aluno deve estar ativo para ser matriculado.'
      });
    }

    // Verificar se turma existe e está ativa
    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        _count: {
          select: {
            enrollments: {
              where: { status: 'ACTIVE' }
            }
          }
        }
      }
    });

    if (!classData) {
      return res.status(400).json({
        error: 'Turma não encontrada.'
      });
    }

    if (classData.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'Turma deve estar ativa para receber matrículas.'
      });
    }

    // Verificar se turma não está lotada
    if (classData._count.enrollments >= classData.maxStudents) {
      return res.status(400).json({
        error: `Turma já atingiu o limite máximo de ${classData.maxStudents} alunos.`
      });
    }

    // Verificar se aluno já está matriculado na turma
    const existingEnrollment = await prisma.enrollment.findFirst({
      where: {
        studentId,
        classId,
        status: { in: ['ACTIVE', 'INACTIVE'] }
      }
    });

    if (existingEnrollment) {
      return res.status(400).json({
        error: 'Aluno já está matriculado nesta turma.'
      });
    }

    // Verificar se aluno já está matriculado em outra turma do mesmo ano/semestre
    const conflictingEnrollment = await prisma.enrollment.findFirst({
      where: {
        studentId,
        status: 'ACTIVE',
        class: {
          year: classData.year,
          semester: classData.semester
        }
      },
      include: {
        class: {
          select: {
            name: true,
            year: true,
            semester: true
          }
        }
      }
    });

    if (conflictingEnrollment) {
      return res.status(400).json({
        error: `Aluno já está matriculado na turma "${conflictingEnrollment.class.name}" no mesmo período (${conflictingEnrollment.class.year}/${conflictingEnrollment.class.semester}).`
      });
    }

    // Criar matrícula
    const enrollment = await prisma.enrollment.create({
      data: {
        studentId,
        classId,
        status,
        enrolledAt: new Date()
      },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            email: true,
            enrollment: true,
            photoUrl: true,
            status: true
          }
        },
        class: {
          select: {
            id: true,
            name: true,
            year: true,
            semester: true,
            status: true,
            teacher: {
              select: {
                id: true,
                name: true,
                subject: true
              }
            }
          }
        }
      }
    });

    res.status(201).json({
      message: 'Matrícula criada com sucesso.',
      enrollment
    });
  } catch (error) {
    console.error('Erro ao criar matrícula:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * PUT /api/enrollments/:id
 * Atualizar matrícula
 */
router.put('/:id', [
  authenticateToken,
  requireAdmin,
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED', 'DROPPED']).withMessage('Status inválido.'),
  body('completedAt').optional().isISO8601().withMessage('Data de conclusão inválida.'),
  body('droppedAt').optional().isISO8601().withMessage('Data de desistência inválida.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { id } = req.params;
    const {
      status,
      completedAt,
      droppedAt
    } = req.body;

    // Verificar se matrícula existe
    const existingEnrollment = await prisma.enrollment.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            name: true
          }
        },
        class: {
          select: {
            name: true
          }
        }
      }
    });

    if (!existingEnrollment) {
      return res.status(404).json({
        error: 'Matrícula não encontrada.'
      });
    }

    // Preparar dados de atualização
    const updateData = {};
    
    if (status !== undefined) {
      updateData.status = status;
      
      // Definir datas automaticamente baseado no status
      if (status === 'COMPLETED' && !completedAt) {
        updateData.completedAt = new Date();
      } else if (status === 'DROPPED' && !droppedAt) {
        updateData.droppedAt = new Date();
      } else if (status === 'ACTIVE') {
        // Limpar datas se voltou para ativo
        updateData.completedAt = null;
        updateData.droppedAt = null;
      }
    }
    
    if (completedAt !== undefined) {
      updateData.completedAt = completedAt ? new Date(completedAt) : null;
    }
    
    if (droppedAt !== undefined) {
      updateData.droppedAt = droppedAt ? new Date(droppedAt) : null;
    }

    // Atualizar matrícula
    const enrollment = await prisma.enrollment.update({
      where: { id },
      data: updateData,
      include: {
        student: {
          select: {
            id: true,
            name: true,
            email: true,
            enrollment: true,
            photoUrl: true,
            status: true
          }
        },
        class: {
          select: {
            id: true,
            name: true,
            year: true,
            semester: true,
            status: true,
            teacher: {
              select: {
                id: true,
                name: true,
                subject: true
              }
            }
          }
        }
      }
    });

    res.json({
      message: 'Matrícula atualizada com sucesso.',
      enrollment
    });
  } catch (error) {
    console.error('Erro ao atualizar matrícula:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * DELETE /api/enrollments/:id
 * Excluir matrícula
 */
router.delete('/:id', [authenticateToken, requireAdmin], async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar se matrícula existe
    const enrollment = await prisma.enrollment.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            name: true
          }
        },
        class: {
          select: {
            name: true
          }
        }
      }
    });

    if (!enrollment) {
      return res.status(404).json({
        error: 'Matrícula não encontrada.'
      });
    }

    // Excluir matrícula
    await prisma.enrollment.delete({
      where: { id }
    });

    res.json({
      message: `Matrícula de ${enrollment.student.name} na turma ${enrollment.class.name} foi excluída com sucesso.`
    });
  } catch (error) {
    console.error('Erro ao excluir matrícula:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/enrollments/bulk
 * Matricular múltiplos alunos em uma turma
 */
router.post('/bulk', [
  authenticateToken,
  requireAdmin,
  body('classId').isUUID().withMessage('ID da turma inválido.'),
  body('studentIds').isArray({ min: 1 }).withMessage('Lista de IDs de alunos deve ter pelo menos 1 item.'),
  body('studentIds.*').isUUID().withMessage('Todos os IDs de alunos devem ser válidos.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED', 'DROPPED']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const {
      classId,
      studentIds,
      status = 'ACTIVE'
    } = req.body;

    // Verificar se turma existe e está ativa
    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        _count: {
          select: {
            enrollments: {
              where: { status: 'ACTIVE' }
            }
          }
        }
      }
    });

    if (!classData) {
      return res.status(400).json({
        error: 'Turma não encontrada.'
      });
    }

    if (classData.status !== 'ACTIVE') {
      return res.status(400).json({
        error: 'Turma deve estar ativa para receber matrículas.'
      });
    }

    // Verificar se há vagas suficientes
    const availableSlots = classData.maxStudents - classData._count.enrollments;
    if (studentIds.length > availableSlots) {
      return res.status(400).json({
        error: `Turma possui apenas ${availableSlots} vagas disponíveis, mas foram solicitadas ${studentIds.length} matrículas.`
      });
    }

    // Verificar se todos os alunos existem e estão ativos
    const students = await prisma.student.findMany({
      where: {
        id: { in: studentIds },
        status: 'ACTIVE'
      }
    });

    if (students.length !== studentIds.length) {
      const foundIds = students.map(s => s.id);
      const missingIds = studentIds.filter(id => !foundIds.includes(id));
      return res.status(400).json({
        error: 'Alguns alunos não foram encontrados ou não estão ativos.',
        missingStudentIds: missingIds
      });
    }

    // Verificar conflitos de matrícula
    const existingEnrollments = await prisma.enrollment.findMany({
      where: {
        studentId: { in: studentIds },
        OR: [
          {
            classId,
            status: { in: ['ACTIVE', 'INACTIVE'] }
          },
          {
            status: 'ACTIVE',
            class: {
              year: classData.year,
              semester: classData.semester
            }
          }
        ]
      },
      include: {
        student: {
          select: {
            name: true
          }
        },
        class: {
          select: {
            name: true
          }
        }
      }
    });

    if (existingEnrollments.length > 0) {
      const conflicts = existingEnrollments.map(e => 
        `${e.student.name} (já matriculado em ${e.class.name})`
      );
      return res.status(400).json({
        error: 'Alguns alunos já possuem matrículas conflitantes.',
        conflicts
      });
    }

    // Criar matrículas em lote
    const enrollmentData = studentIds.map(studentId => ({
      studentId,
      classId,
      status,
      enrolledAt: new Date()
    }));

    const enrollments = await prisma.enrollment.createMany({
      data: enrollmentData
    });

    // Buscar matrículas criadas com dados completos
    const createdEnrollments = await prisma.enrollment.findMany({
      where: {
        studentId: { in: studentIds },
        classId
      },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            email: true,
            enrollment: true
          }
        },
        class: {
          select: {
            id: true,
            name: true,
            year: true,
            semester: true
          }
        }
      }
    });

    res.status(201).json({
      message: `${enrollments.count} matrículas criadas com sucesso.`,
      enrollments: createdEnrollments
    });
  } catch (error) {
    console.error('Erro ao criar matrículas em lote:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

module.exports = router;