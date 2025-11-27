const dotenv = require('dotenv');
dotenv.config();
const cookieParser = require('cookie-parser');
const admin = require('firebase-admin');
const express = require('express');
const cors = require('cors');
const app = express()
const port = process.env.PORT || 3000
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decoded)

app.use(cors({
    origin: 'https://lms-auth-e8d83.web.app',
    credentials: true,
}));

app.use(express.json())
app.use(cookieParser());


// Initialize Firebase Admin SDK
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});


// --- NEW MIDDLEWARE TO VERIFY THE COOKIE ---
const verifySessionCookie = async (req, res, next) => {
    // 1. Get the cookie from the incoming request
    const sessionCookie = req.cookies.__session || '';


    // 2. If no cookie is found, deny access
    if (!sessionCookie) {
        return res.status(401).json({ message: "Access denied." });
    }

    try {
        // 3. Verify the cookie using Firebase Admin SDK
        const decodedClaims = await admin.auth().verifySessionCookie(sessionCookie, true);

        // 4. If the cookie is valid, attach user data to the request and continue
        req.user = decodedClaims;
        next();
    } catch (error) {
        console.error("Error verifying session cookie:", error);
        res.status(403).json({ message: "Invalid or expired session." });
    }
};

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.69gn8yn.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;


const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        const userCollection = client.db("lmsDB").collection("users")
        const courseCollection = client.db("lmsDB").collection("courses")
        const enrolledCourseCollection = client.db("lmsDB").collection("enrolledCourses")


        // --- NEW ENDPOINT TO HANDLE LOGIN AND SET COOKIE ---
        app.post('/api/sessionLogin', async (req, res) => {
            // 1. Get the ID token from the body of the request
            const idToken = req.body.idToken;

            // 2. Set how long the session cookie should last (e.g., 5 days)
            const expiresIn = 60 * 60 * 24 * 5 * 1000;

            try {
                // 3. Use Firebase Admin to create a secure session cookie
                const sessionCookie = await admin.auth().createSessionCookie(idToken, { expiresIn });
                const options = { maxAge: expiresIn, httpOnly: true, secure: true, sameSite: 'none' }; // secure: true in production

                // 4. Send the cookie back to the browser
                res.cookie('__session', sessionCookie, options);
                res.status(200).send({ message: 'Success!' });
            } catch (error) {
                console.error("Error creating session cookie:", error);
                res.status(401).send({ message: 'Authorization failed.' });
            }
        });


        // User APIS
        // Register
        app.post('/users', verifySessionCookie, async (req, res) => {
            const userInformation = req.body
            const result = await userCollection.insertOne(userInformation)

            res.send(result)
        })


        // Course APIs
        // Storing a Course 
        app.post('/addcourse', verifySessionCookie, async (req, res) => {
            const courseInformation = req.body
            const result = await courseCollection.insertOne(courseInformation)

            res.send(result)
        })


        // API for fetching 6 Latest Courses from DB
        app.get('/selectedCourses', async (req, res) => {

            const [latestCourses, popularCourses] = await Promise.all([
                // Query for latest courses
                courseCollection.find()
                    .sort({ createdAt: -1 })
                    .limit(6)
                    .toArray(),

                // Query for popular courses
                courseCollection.find()
                    .sort({ numberofEnrolment: -1 }) // Ensure you have this field and it's updated!
                    .limit(6)
                    .toArray()
            ]);

            res.send(
                {
                    latestCourses,
                    popularCourses
                }
            )
            // res.status(200).json({
            //     latestCourses: latestCourses,
            //     popularCourses: popularCourses
            // });
        })


        // API for fetching all courses
        app.get('/courses', async (req, res) => {
            const allCourses = await courseCollection.find().toArray()

            res.send(allCourses)
        })

        // API for fetching individual course detail
        app.get('/course/:id', verifySessionCookie, async (req, res) => {
            const id = req.params.id

            const query = { _id: new ObjectId(id) }
            const result = await courseCollection.findOne(query)

            res.send(result)
        })

        // API for courses created by users (email)
        // To receive email from client side, POST is used
        app.post('/myCourses', verifySessionCookie, async (req, res) => {
            const userEmail = req.user.email;
            const query = { userEmail: userEmail }
            const myCourses = await courseCollection.find(query).toArray()

            res.send(myCourses)
        })

        // Enrol Course API
        app.post('/enrolCourse', verifySessionCookie, async (req, res) => {
            let enrolledCourseInfo = req.body


            // Storing enrolled course information
            const courseID = enrolledCourseInfo._id

            enrolledCourseInfo = {
                courseID: courseID,
                enorlledUser: enrolledCourseInfo.loggedinUserEmail,
            }

            const result = await enrolledCourseCollection.insertOne(enrolledCourseInfo)

            if (result) {
                // Updating Number of Enrolment field in the course collection
                const updatedResult = await courseCollection.updateOne(
                    { _id: new ObjectId(courseID) },
                    { $inc: { numberofEnrolment: 1 } }
                );
            }

            res.send(result)
        })


        // Delete Course API
        app.delete('/delete/', verifySessionCookie, async (req, res) => {
            const courseInformation = req.body.courseInformation;
            const courseID = courseInformation.courseID
            const userEmail = courseInformation.userEmail

            const result = await courseCollection.deleteOne({
                _id: new ObjectId(courseID),
                userEmail: userEmail
            });

            res.send(result)
        })


        // Update Course API
        app.patch('/updateCourse/:id', verifySessionCookie, async (req, res) => {
            const courseID = req.params.id
            const updatedData = req.body;

            const result = await courseCollection.updateOne(
                { _id: new ObjectId(courseID) },
                { $set: updatedData }
            );

            res.send(result)

        })

        // Enrollment APIs
        // API for enrolled courses created by users (email)
        // To receive email from client side, POST is used
        app.post('/myEnrolledCourses', verifySessionCookie, async (req, res) => {
            const userEmail = req.body.email
            const query = { enorlledUser: userEmail }
            const enrolledCourses = await enrolledCourseCollection.find(query).toArray();
            const courseIds = enrolledCourses.map(enrollment => enrollment.courseID);

            const objectCourseIds = courseIds.map(id => new ObjectId(id));

            const enrolledCoursesDetails = await courseCollection.find({
                _id: { $in: objectCourseIds }
            }).toArray();

            res.send(enrolledCoursesDetails)
        })


        // Unenroll API
        app.delete('/unenroll/:id', verifySessionCookie, async (req, res) => {
            const courseInformation = req.body.courseInformation;

            const courseID = courseInformation.courseID
            const enrolledUser = courseInformation.enrolledUser

            const result = await enrolledCourseCollection.deleteOne({
                courseID: courseID,
                enorlledUser: enrolledUser
            });

            if (result.deletedCount === 0) {
                return res.status(404).json({ message: 'Enrollment not found for this user and course.' });
            }

            res.send(result)
        })

    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);

app.get('/', (req, res) => {
    res.send("CMS Server Up and Running!")
})

app.listen(port, () => {
    console.log(`CMS server is running on port: ${port}`)
})

